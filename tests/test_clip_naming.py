"""Exercises clip naming: clip windows, rekordbox play spans, names, collisions and the namer, with fake history."""

import contextlib
import io
import sys
import tempfile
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
    Play('Chlär', 'Next One (Extended Mix)', utc('2026-12-08 02:38:20.000'), 400),
]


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
                     'reel-07dic-23-30-Percussive Gravity-Procombo.mp4', 'Backtrack_2026-12-07_23-30-59.txt'):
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
                         [('Oruam Zior', 65.0), ('Chlär', 25.0)])
        self.assertEqual(clip_naming.main_play(heard).title, 'Confuso')

    def test_the_last_track_ends_with_its_length(self):
        start, end = clip_window('Backtrack_2026-12-08_00-00-00.mp4')
        self.assertEqual(clip_naming.overlapping_plays(start, end, NIGHT, LAG), [])

    def test_no_history_hears_nothing(self):
        start, end = clip_window('Backtrack_2026-12-07_23-30-59.mp4')
        self.assertEqual(clip_naming.overlapping_plays(start, end, [], LAG), [])


class NamingTest(unittest.TestCase):
    def test_only_original_mix_is_dropped_from_the_song(self):
        self.assertEqual(clip_naming.song_title('Percussive Gravity (Original Mix)'), 'Percussive Gravity')
        self.assertEqual(clip_naming.song_title('Sauna (original mix) '), 'Sauna')
        self.assertEqual(clip_naming.song_title('Next One (Extended Mix)'), 'Next One (Extended Mix)')
        self.assertEqual(clip_naming.song_title('Original Mix Tape'), 'Original Mix Tape')

    def test_windows_invalid_characters_go_and_unicode_stays(self):
        self.assertEqual(clip_naming.safe_part('AC/DC: "Live" <at> home?*|\\'), 'AC DC Live at home')
        self.assertEqual(clip_naming.safe_part('Chlär'), 'Chlär')
        self.assertEqual(clip_naming.safe_part('Trailing dots...  '), 'Trailing dots')

    def test_spanish_short_month(self):
        months = [clip_naming.spanish_day(datetime(2026, month, 7)) for month in range(1, 13)]
        self.assertEqual(months, ['07ene', '07feb', '07mar', '07abr', '07may', '07jun',
                                  '07jul', '07ago', '07sep', '07oct', '07nov', '07dic'])

    def test_reel_name(self):
        saved_at = datetime(2026, 12, 7, 23, 30, 59, tzinfo=UTC_MINUS_3)
        self.assertEqual(clip_naming.reel_stem(saved_at, NIGHT[0]),
                         'reel-07dic-23-30-Percussive Gravity-Procombo')

    def test_credits_list_every_track_with_its_full_title(self):
        self.assertEqual(clip_naming.credits(NIGHT[2:]),
                         'Oruam Zior – Confuso\nChlär – Next One (Extended Mix)\n')

    def test_a_taken_name_gets_a_number(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            self.assertEqual(clip_naming.free_stem(folder, 'reel-a', '.mp4'), 'reel-a')
            (folder / 'reel-a.mp4').touch()
            self.assertEqual(clip_naming.free_stem(folder, 'reel-a', '.mp4'), 'reel-a-2')
            (folder / 'reel-a-2.txt').touch()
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
        self.assertEqual(self.names(), [
            'Backtrack_2026-12-07_23-00-00.mp4',
            'reel-07dic-23-37-Confuso-Oruam Zior.mp4',
            'reel-07dic-23-37-Confuso-Oruam Zior.txt',
        ])
        sidecar = self.folder / 'reel-07dic-23-37-Confuso-Oruam Zior.txt'
        self.assertEqual(sidecar.read_text(encoding='utf-8'),
                         'Oruam Zior – Confuso\nChlär – Next One (Extended Mix)\n')
        self.assertEqual((self.folder / 'reel-07dic-23-37-Confuso-Oruam Zior.mp4').read_bytes(), b'video')

    def test_a_clip_still_being_written_waits(self):
        clip = self.folder / 'Backtrack_2026-12-07_23-30-59.mp4'
        clip.write_bytes(b'part')
        self.poll('2026-12-08 02:33:00')
        clip.write_bytes(b'part and more')
        self.poll('2026-12-08 02:33:15')
        self.assertIn(clip.name, self.names())
        self.poll('2026-12-08 02:33:30')
        self.assertIn('reel-07dic-23-30-Percussive Gravity-Procombo.mp4', self.names())

    def test_same_minute_same_track_gets_a_number(self):
        for name in ('Backtrack_2026-12-07_23-30-05.mp4', 'Backtrack_2026-12-07_23-30-59.mp4'):
            (self.folder / name).write_bytes(b'v')
        self.poll('2026-12-08 02:33:00')
        self.poll('2026-12-08 02:33:15')
        self.assertEqual([name for name in self.names() if name.endswith('.mp4')], [
            'Backtrack_2026-12-07_23-00-00.mp4',
            'reel-07dic-23-30-Percussive Gravity-Procombo-2.mp4',
            'reel-07dic-23-30-Percussive Gravity-Procombo.mp4',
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
        self.assertIn('reel-07dic-23-30-Percussive Gravity-Procombo.mp4', self.names())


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
