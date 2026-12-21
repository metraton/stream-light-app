"""Exercises clip naming: clip windows, rekordbox play spans, names, collisions and the namer, with fake history."""

import contextlib
import io
import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import clip_naming  # noqa: E402
from clip_naming import ClipSource, Play  # noqa: E402

UTC_MINUS_3 = timezone(timedelta(hours=-3))
LAG = timedelta(seconds=60)


def utc(text):
    return datetime.fromisoformat(text).replace(tzinfo=timezone.utc)


# The session of 2026-12-07 as rekordbox logged it (djmdSongHistory.created_at, UTC).
NIGHT = [
    Play('Procombo', 'Percussive Gravity (Original Mix)', utc('2026-12-08 02:29:11.535'), 300),
    Play('Vilchezz', 'Glam and Grime', utc('2026-12-08 02:32:35.246'), 325),
    Play('Oruam Zior', 'Confuso', utc('2026-12-08 02:35:00.000'), 280),
    Play('Remco Beekwilder', 'Konsequent (Original Mix)', utc('2026-12-08 02:38:20.000'), 400),
]
SAVED_23_37_45 = datetime(2026, 12, 7, 23, 37, 45, tzinfo=UTC_MINUS_3)


def clip_window(name, seconds=90):
    saved_at = clip_naming.clip_saved_at(name, 'Backtrack', UTC_MINUS_3)
    return saved_at - timedelta(seconds=seconds), saved_at


class ClipNameTest(unittest.TestCase):
    def test_backtrack_name_is_its_local_save_time(self):
        saved_at = clip_naming.clip_saved_at('Backtrack_2026-12-07_23-30-59.mp4', 'Backtrack', UTC_MINUS_3)
        self.assertEqual(saved_at, datetime(2026, 12, 7, 23, 30, 59, tzinfo=UTC_MINUS_3))
        self.assertEqual(saved_at.astimezone(timezone.utc), utc('2026-12-08 02:30:59'))

    def test_replay_buffer_name_with_or_without_spaces(self):
        for name in ('Replay_2026-12-07_23-30-59.mp4', 'Replay 2026-12-07 23-30-59.mkv'):
            self.assertEqual(clip_naming.clip_saved_at(name, 'Replay', UTC_MINUS_3),
                             datetime(2026, 12, 7, 23, 30, 59, tzinfo=UTC_MINUS_3), name)

    def test_other_files_are_not_clips(self):
        for name in ('Backtrack_2026-12-07_23-30-59.mp4', '2026-12-07_22-52-10.mp4',
                     'reel-07dic-23-30-Procombo-Percussive-Gravity.mp4', 'Backtrack_2026-12-07_23-30-59.txt'):
            self.assertIsNone(clip_naming.clip_saved_at(name, 'Replay', UTC_MINUS_3), name)


class OverlapTest(unittest.TestCase):
    def test_a_clip_inside_one_track_hears_only_that_track(self):
        start, end = clip_window('Backtrack_2026-12-07_23-30-59.mp4')
        heard = clip_naming.overlapping_plays(start, end, NIGHT, LAG)
        self.assertEqual([(play.title, seconds) for play, seconds in heard],
                         [('Percussive Gravity (Original Mix)', 90.0)])

    def test_a_clip_across_a_transition_hears_both_in_play_order(self):
        start, end = clip_window('Backtrack_2026-12-07_23-37-45.mp4')
        heard = clip_naming.overlapping_plays(start, end, NIGHT, LAG)
        self.assertEqual([(play.artist, seconds) for play, seconds in heard],
                         [('Oruam Zior', 65.0), ('Remco Beekwilder', 25.0)])

    def test_the_last_track_ends_with_its_length(self):
        start, end = clip_window('Backtrack_2026-12-08_00-00-00.mp4')
        self.assertEqual(clip_naming.overlapping_plays(start, end, NIGHT, LAG), [])

    def test_no_history_hears_nothing(self):
        start, end = clip_window('Backtrack_2026-12-07_23-30-59.mp4')
        self.assertEqual(clip_naming.overlapping_plays(start, end, [], LAG), [])


class NamedPlaysTest(unittest.TestCase):
    def named(self, clip, plays=NIGHT, seconds=90):
        start, end = clip_window(clip, seconds)
        heard = clip_naming.overlapping_plays(start, end, plays, LAG)
        return [play.artist for play in clip_naming.named_plays(heard, plays)]

    def test_two_tracks_heard_are_both_named_in_play_order(self):
        self.assertEqual(self.named('Backtrack_2026-12-07_23-37-45.mp4'), ['Oruam Zior', 'Remco Beekwilder'])

    def test_one_track_heard_is_named_after_the_track_before_it(self):
        self.assertEqual(self.named('Backtrack_2026-12-07_23-33-50.mp4'), ['Procombo', 'Vilchezz'])

    def test_the_first_track_of_the_set_is_named_alone(self):
        self.assertEqual(self.named('Backtrack_2026-12-07_23-30-59.mp4'), ['Procombo'])

    def test_more_than_two_heard_keeps_the_two_heard_longest_in_play_order(self):
        quick = [
            Play('A', 'a', utc('2026-12-08 02:30:00'), 300),
            Play('B', 'b', utc('2026-12-08 02:32:10'), 300),
            Play('C', 'c', utc('2026-12-08 02:32:30'), 300),
            Play('D', 'd', utc('2026-12-08 02:33:30'), 300),
        ]
        start, end = clip_window('Backtrack_2026-12-07_23-32-00.mp4', seconds=120)
        heard = clip_naming.overlapping_plays(start, end, quick, LAG)
        self.assertEqual([(play.artist, seconds) for play, seconds in heard],
                         [('A', 70.0), ('B', 20.0), ('C', 30.0)])
        self.assertEqual([play.artist for play in clip_naming.named_plays(heard, quick)], ['A', 'C'])


class NamingTest(unittest.TestCase):
    def test_only_original_mix_is_dropped_from_the_song(self):
        self.assertEqual(clip_naming.song_title('Percussive Gravity (Original Mix)'), 'Percussive Gravity')
        self.assertEqual(clip_naming.song_title('Sauna (original mix) '), 'Sauna')
        self.assertEqual(clip_naming.song_title('Next One (Extended Mix)'), 'Next One (Extended Mix)')
        self.assertEqual(clip_naming.song_title('Original Mix Tape'), 'Original Mix Tape')

    def test_windows_invalid_characters_and_spaces_become_single_hyphens_and_unicode_stays(self):
        self.assertEqual(clip_naming.name_part('AC/DC: "Live" <at> home?*|\\'), 'AC-DC-Live-at-home')
        self.assertEqual(clip_naming.name_part('Chlär'), 'Chlär')
        self.assertEqual(clip_naming.name_part('Trailing dots...  '), 'Trailing-dots')
        self.assertEqual(clip_naming.name_part(' -Oruam  -  Zior- '), 'Oruam-Zior')
        self.assertEqual(clip_naming.name_part('Bicep + Hammer'), 'Bicep-Hammer')

    def test_spanish_short_month(self):
        months = [clip_naming.spanish_day(datetime(2026, month, 7)) for month in range(1, 13)]
        self.assertEqual(months, ['07ene', '07feb', '07mar', '07abr', '07may', '07jun',
                                  '07jul', '07ago', '07sep', '07oct', '07nov', '07dic'])

    def test_reel_name_joins_artist_and_title_with_hyphens_and_tracks_with_plus(self):
        self.assertEqual(clip_naming.reel_stem(SAVED_23_37_45, NIGHT[2:]),
                         'reel-07dic-23-37-Oruam-Zior-Confuso+Remco-Beekwilder-Konsequent')
        self.assertEqual(clip_naming.reel_stem(SAVED_23_37_45, NIGHT[:1]),
                         'reel-07dic-23-37-Procombo-Percussive-Gravity')

    def test_long_titles_are_shortened_to_fit_and_artists_stay_whole(self):
        long_plays = [Play('Artist Number One', 'A Very Long Title ' * 8, utc('2026-12-08 02:35:00')),
                      Play('Second Artist', 'Short', utc('2026-12-08 02:38:20'))]
        full = clip_naming.reel_stem(SAVED_23_37_45, long_plays)
        stem = clip_naming.reel_stem(SAVED_23_37_45, long_plays, limit=100)
        self.assertGreater(len(full), 100)
        self.assertLessEqual(len(stem), 100)
        self.assertTrue(stem.startswith('reel-07dic-23-37-Artist-Number-One-A-Very-Long'), stem)
        self.assertTrue(stem.endswith('+Second-Artist-Short'), stem)
        self.assertNotIn('--', stem)

    def test_a_taken_name_gets_a_number(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            self.assertEqual(clip_naming.free_stem(folder, 'reel-a', '.mp4'), 'reel-a')
            (folder / 'reel-a.mp4').touch()
            self.assertEqual(clip_naming.free_stem(folder, 'reel-a', '.mp4'), 'reel-a-2')
            (folder / 'reel-a-2.mp4').touch()
            self.assertEqual(clip_naming.free_stem(folder, 'reel-a', '.mp4'), 'reel-a-3')


class ClipNamerTest(unittest.TestCase):
    """Runs the namer poll by poll on a temporary folder with a fake rekordbox history."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.history = list(NIGHT)
        self.reads = []
        (self.folder / 'Backtrack_2026-12-07_23-00-00.mp4').write_bytes(b'old')
        self.namer = clip_naming.ClipNamer([ClipSource(self.folder, 'Backtrack', 90)], self.read_plays,
                                           zone=UTC_MINUS_3)

    def read_plays(self, since, until):
        self.reads.append((since, until))
        return [play for play in self.history if since <= play.logged_at <= until]

    def poll(self, at):
        self.namer.poll(utc(at))

    def names(self):
        return sorted(path.name for path in self.folder.iterdir())

    def test_a_new_clip_is_named_once_rekordbox_has_logged_its_window(self):
        clip = self.folder / 'Backtrack_2026-12-07_23-37-45.mp4'
        clip.write_bytes(b'video')
        self.poll('2026-12-08 02:37:50')
        self.poll('2026-12-08 02:38:20')
        self.assertIn(clip.name, self.names())
        self.assertEqual(self.reads, [], 'rekordbox is not read before the lag has passed')

        self.poll('2026-12-08 02:38:50')
        renamed = 'reel-07dic-23-37-Oruam-Zior-Confuso+Remco-Beekwilder-Konsequent.mp4'
        self.assertEqual(self.names(), ['Backtrack_2026-12-07_23-00-00.mp4', renamed], 'no .txt sidecar is written')
        self.assertEqual((self.folder / renamed).read_bytes(), b'video')

    def test_a_deep_folder_and_long_titles_keep_the_full_path_under_the_limit(self):
        deep = self.folder / ('carpeta-muy-larga-' * 4)
        deep.mkdir()
        self.namer = clip_naming.ClipNamer([ClipSource(deep, 'Backtrack', 90)], self.read_plays, zone=UTC_MINUS_3)
        (deep / 'Backtrack_2026-12-07_23-37-45.mp4').write_bytes(b'v')
        self.history = [Play('Oruam Zior', 'Confuso ' * 30, NIGHT[2].logged_at, 280),
                        Play('Remco Beekwilder', 'Konsequent ' * 30, NIGHT[3].logged_at, 400)]
        self.namer.poll(utc('2026-12-08 02:37:50'))
        self.namer.poll(utc('2026-12-08 02:38:50'))
        [renamed] = list(deep.iterdir())
        self.assertLessEqual(len(str(renamed)) + clip_naming.COLLISION_ROOM, clip_naming.PATH_LIMIT, renamed.name)
        self.assertRegex(renamed.name, r'^reel-07dic-23-37-Oruam-Zior-Confuso-.+\+Remco-Beekwilder-Konsequent-.+\.mp4$')

    def test_a_clip_still_being_written_waits(self):
        clip = self.folder / 'Backtrack_2026-12-07_23-30-59.mp4'
        clip.write_bytes(b'part')
        self.poll('2026-12-08 02:33:00')
        clip.write_bytes(b'part and more')
        self.poll('2026-12-08 02:33:15')
        self.assertIn(clip.name, self.names())
        self.poll('2026-12-08 02:33:30')
        self.assertIn('reel-07dic-23-30-Procombo-Percussive-Gravity.mp4', self.names())

    def test_same_minute_same_track_gets_a_number(self):
        for name in ('Backtrack_2026-12-07_23-30-05.mp4', 'Backtrack_2026-12-07_23-30-59.mp4'):
            (self.folder / name).write_bytes(b'v')
        self.poll('2026-12-08 02:33:00')
        self.poll('2026-12-08 02:33:15')
        self.assertEqual([name for name in self.names() if name.endswith('.mp4')], [
            'Backtrack_2026-12-07_23-00-00.mp4',
            'reel-07dic-23-30-Procombo-Percussive-Gravity-2.mp4',
            'reel-07dic-23-30-Procombo-Percussive-Gravity.mp4',
        ])

    def test_no_track_leaves_the_name_unchanged_after_giving_up(self):
        self.history = []
        clip = self.folder / 'Backtrack_2026-12-07_23-30-59.mp4'
        clip.write_bytes(b'v')
        self.poll('2026-12-08 02:31:00')
        self.poll('2026-12-08 02:33:00')
        self.assertEqual(len(self.reads), 1)
        with self.assertLogs('clips', level='WARNING') as logs:
            self.poll('2026-12-08 02:36:01')
        self.assertIn('left unchanged', logs.output[0])
        self.poll('2026-12-08 02:40:00')
        self.assertEqual(len(self.reads), 2, 'a clip given up on is not read again')
        self.assertEqual(self.names(), ['Backtrack_2026-12-07_23-00-00.mp4', clip.name])

    def test_an_unreadable_library_is_retried(self):
        clip = self.folder / 'Backtrack_2026-12-07_23-30-59.mp4'
        clip.write_bytes(b'v')
        history, self.history = self.history, None

        def locked(since, until):
            if self.history is None:
                raise clip_naming.HistoryUnavailable('database is locked')
            return self.read_plays(since, until)

        self.namer._read_plays = locked
        self.poll('2026-12-08 02:33:00')
        self.poll('2026-12-08 02:33:15')
        self.assertIn(clip.name, self.names())
        self.history = history
        self.poll('2026-12-08 02:33:30')
        self.assertIn('reel-07dic-23-30-Procombo-Percussive-Gravity.mp4', self.names())


class ClipEventsTest(unittest.TestCase):
    """The page's clip notices: what the namer reports as clips appear, get named, give up or never come."""

    read_plays = ClipNamerTest.read_plays
    poll = ClipNamerTest.poll

    def setUp(self):
        ClipNamerTest.setUp(self)
        self.events = []
        self.namer = clip_naming.ClipNamer([ClipSource(self.folder, 'Backtrack', 90)], self.read_plays,
                                           zone=UTC_MINUS_3, on_event=self.events.append)

    def test_a_saved_clip_is_reported_then_its_new_name(self):
        self.namer.expect_clip(utc('2026-12-08 02:37:46'))
        (self.folder / 'Backtrack_2026-12-07_23-37-45.mp4').write_bytes(b'video')
        self.poll('2026-12-08 02:37:50')
        self.poll('2026-12-08 02:38:50')
        self.poll('2026-12-08 02:40:00')
        self.assertEqual(self.events, [
            {'state': 'saved', 'file': 'Backtrack_2026-12-07_23-37-45.mp4'},
            {'state': 'named', 'file': 'reel-07dic-23-37-Oruam-Zior-Confuso+Remco-Beekwilder-Konsequent.mp4'},
        ])

    def test_a_clip_asked_for_and_never_written_is_reported_missing_once(self):
        self.namer.expect_clip(utc('2026-12-08 02:30:00'))
        self.poll('2026-12-08 02:30:29')
        self.assertEqual(self.events, [])
        with self.assertLogs('clips', level='WARNING') as logs:
            self.poll('2026-12-08 02:30:30')
        self.assertIn('none was written', logs.output[0])
        self.poll('2026-12-08 02:31:00')
        self.assertEqual(self.events, [{'state': 'missing', 'file': None}])

    def test_a_clip_with_no_track_is_reported_unnamed(self):
        self.history = []
        (self.folder / 'Backtrack_2026-12-07_23-30-59.mp4').write_bytes(b'v')
        self.poll('2026-12-08 02:31:00')
        with self.assertLogs('clips', level='WARNING'):
            self.poll('2026-12-08 02:36:01')
        self.assertEqual(self.events[-1], {'state': 'unnamed', 'file': 'Backtrack_2026-12-07_23-30-59.mp4'})

    def test_a_running_namer_looks_every_second_while_a_clip_is_expected_and_stops(self):
        self.namer.expect_clip()
        thread = threading.Thread(target=self.namer.run_forever)
        thread.start()
        (self.folder / 'Backtrack_2026-12-07_23-37-45.mp4').write_bytes(b'video')
        deadline = time.monotonic() + 5
        while not self.events and time.monotonic() < deadline:
            time.sleep(0.05)
        self.namer.stop()
        thread.join(5)
        self.assertEqual(self.events[0]['state'], 'saved')
        self.assertFalse(thread.is_alive())


class StartTest(unittest.TestCase):
    def test_without_pyrekordbox_naming_is_off_with_one_line(self):
        missing = ImportError("No module named 'pyrekordbox'", name='pyrekordbox')
        stderr = io.StringIO()
        with mock.patch.object(clip_naming, 'rekordbox_reader', side_effect=missing), \
                contextlib.redirect_stderr(stderr):
            self.assertIsNone(clip_naming.start_clip_namer())
        lines = stderr.getvalue().splitlines()
        self.assertEqual(len(lines), 1)
        self.assertIn('pyrekordbox', lines[0])
        self.assertIn('requirements.txt', lines[0])


if __name__ == '__main__':
    unittest.main()
