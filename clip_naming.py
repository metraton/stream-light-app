"""Names new OBS clips after the rekordbox tracks heard in them; the rekordbox library is only ever read."""

import logging
import os
import re
import sys
import threading
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

log = logging.getLogger('clips')

VIDEOS = Path.home() / 'Videos'
REKORDBOX_DB = Path(os.environ.get('APPDATA', '')) / 'Pioneer' / 'rekordbox' / 'master.db'
PLAY_LAG_SECONDS = 60
RETRY_SECONDS = 15
EXPECT_POLL_SECONDS = 1
EXPECT_SECONDS = 30
GIVE_UP_SECONDS = 300
LOOKBACK = timedelta(hours=1)

SPANISH_MONTHS = ('ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic')
CLIP_NAME = re.compile(
    r'(?P<prefix>[A-Za-z]+)[ _](?P<stamp>\d{4}-\d{2}-\d{2}[ _]\d{2}-\d{2}-\d{2})\.(?:mp4|mkv|mov|flv|ts)',
    re.IGNORECASE)
ORIGINAL_MIX = re.compile(r'\s*[(\[]original mix[)\]]\s*$', re.IGNORECASE)
INVALID_IN_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
# '+' joins the two tracks, so inside an artist or title it becomes a hyphen like a space.
JOINERS = re.compile(r'[\s+\-]+')
# Under Windows' 260-character MAX_PATH, with room left for a "-NN" collision number.
PATH_LIMIT = 240
COLLISION_ROOM = 3

HISTORY_QUERY = """
    SELECT sh.created_at, c.Title, a.Name, c.Length
    FROM djmdSongHistory sh
    LEFT JOIN djmdContent c ON c.ID = sh.ContentID
    LEFT JOIN djmdArtist a ON a.ID = c.ArtistID
    WHERE sh.created_at >= ? AND sh.created_at <= ? AND COALESCE(sh.rb_local_deleted, 0) = 0
    ORDER BY sh.created_at
"""


@dataclass(frozen=True)
class ClipSource:
    """A folder OBS saves clips into, the file name prefix of those clips and how many seconds each holds."""

    folder: Path
    prefix: str
    seconds: int


# Aitum Vertical's backtrack (install.ps1 -ReelDir, 90 s) and the main Replay
# Buffer (RecRBPrefix in the OBS profile, RecRBTime 20 s, saved to RecFilePath).
CLIP_SOURCES = (
    ClipSource(VIDEOS / 'reel-raw', 'Backtrack', 90),
    ClipSource(VIDEOS, 'Replay', 20),
)


@dataclass(frozen=True)
class Play:
    """One track rekordbox logged as played, logged_at in UTC and length in seconds (None when unknown)."""

    artist: str
    title: str
    logged_at: datetime
    length: int = None


class HistoryUnavailable(Exception):
    """The rekordbox history could not be read this time; the read is worth retrying."""


def clip_saved_at(name, prefix, zone=None):
    """Returns the save time a clip's file name carries, aware in zone (local time when None), or None for other files."""
    match = CLIP_NAME.fullmatch(name)
    if match is None or match['prefix'] != prefix:
        return None
    stamp = datetime.strptime(match['stamp'].replace(' ', '_'), '%Y-%m-%d_%H-%M-%S')
    return stamp.replace(tzinfo=zone) if zone else stamp.astimezone()


def overlapping_plays(window_start, window_end, plays, lag):
    """Returns (play, seconds heard) for every play heard between two aware times, in play order."""
    ordered = sorted(plays, key=lambda play: play.logged_at)
    heard = []
    for index, play in enumerate(ordered):
        start = play.logged_at - lag
        ends = [window_end]
        if index + 1 < len(ordered):
            ends.append(ordered[index + 1].logged_at - lag)
        if play.length:
            ends.append(start + timedelta(seconds=play.length))
        seconds = (min(ends) - max(start, window_start)).total_seconds()
        if seconds > 0:
            heard.append((play, seconds))
    return heard


def named_plays(heard, plays):
    """The two plays a reel is named after, in play order: the two heard longest, or the one heard and the play before it."""
    if len(heard) > 2:
        longest = sorted(heard, key=lambda entry: -entry[1])[:2]
        return sorted((play for play, _ in longest), key=lambda play: play.logged_at)
    if len(heard) == 2:
        return [play for play, _ in heard]
    only = heard[0][0]
    earlier = [play for play in plays if play.logged_at < only.logged_at]
    return [max(earlier, key=lambda play: play.logged_at), only] if earlier else [only]


def song_title(title):
    """The title without a trailing "(Original Mix)"; any other mix name stays."""
    return ORIGINAL_MIX.sub('', title).strip()


def name_part(text):
    """Text as one hyphen-joined piece of a Windows file name: invalid characters, spaces and '+' become one hyphen, Unicode stays."""
    return JOINERS.sub('-', INVALID_IN_NAME.sub(' ', text)).strip('-. ')


def spanish_day(moment):
    return f'{moment.day:02d}{SPANISH_MONTHS[moment.month - 1]}'


def reel_stem(saved_at, plays, limit=None):
    """reel-<DDmmm>-<HH-MM>-<Artist>-<Title>+<Artist>-<Title>, titles shortened longest first to fit limit characters."""
    head = f'reel-{spanish_day(saved_at)}-{saved_at:%H-%M}-'
    artists = [name_part(play.artist) or 'sin-artista' for play in plays]
    titles = [name_part(song_title(play.title)) or 'sin-titulo' for play in plays]

    def stem():
        return head + '+'.join(f'{artist}-{title}' if title else artist for artist, title in zip(artists, titles))

    while limit is not None and len(stem()) > limit and any(titles):
        longest = max(range(len(titles)), key=lambda index: len(titles[index]))
        titles[longest] = titles[longest][:-1].rstrip('-. ')
    return stem()


def stem_limit(folder, suffix):
    """How long a clip's stem may be in folder so its full path stays under PATH_LIMIT."""
    return PATH_LIMIT - len(str(folder)) - len(os.sep) - len(suffix) - COLLISION_ROOM


def free_stem(folder, stem, suffix):
    """The first of stem, stem-2, stem-3... whose clip name is free in folder."""
    candidate, number = stem, 1
    while (folder / f'{candidate}{suffix}').exists():
        number += 1
        candidate = f'{stem}-{number}'
    return candidate


def to_db_time(moment):
    return moment.astimezone(timezone.utc).strftime('%Y-%m-%d %H:%M:%S')


def from_db_time(text):
    """Parses djmdSongHistory.created_at ("2026-12-08 02:29:11.535 +00:00") as an aware time."""
    moment = datetime.fromisoformat(re.sub(r' (?=[+-]\d\d:\d\d$)', '', text))
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def rekordbox_reader(db_path=REKORDBOX_DB):
    """Returns read_plays(since, until) over the rekordbox library; raises ImportError without pyrekordbox."""
    from pyrekordbox.masterdb.database import BLOB
    from pyrekordbox.utils import deobfuscate
    from sqlcipher3 import dbapi2 as sqlcipher

    key = deobfuscate(BLOB)
    uri = Path(db_path).as_uri() + '?mode=ro'

    def read_plays(since, until):
        try:
            connection = sqlcipher.connect(uri, uri=True)
            try:
                connection.execute(f"PRAGMA key = '{key}'")
                rows = connection.execute(HISTORY_QUERY, (to_db_time(since), to_db_time(until))).fetchall()
            finally:
                connection.close()
        except sqlcipher.Error as error:
            raise HistoryUnavailable(str(error)) from error
        return [Play(artist or '', title or '', from_db_time(created_at), length)
                for created_at, title, artist, length in rows]

    return read_plays


@dataclass
class PendingClip:
    source: ClipSource
    saved_at: datetime
    first_seen: datetime
    size: int = -1
    warned: bool = False


class ClipNamer:
    """Renames each clip saved after it starts, once its size holds still and rekordbox has logged its window.

    on_event receives {'state': 'saved' | 'named' | 'unnamed' | 'missing', 'file': name} as clips come and go.
    """

    def __init__(self, sources, read_plays, lag=PLAY_LAG_SECONDS, give_up=GIVE_UP_SECONDS, zone=None, on_event=None):
        self._sources = sources
        self._read_plays = read_plays
        self._lag = timedelta(seconds=lag)
        self._give_up = timedelta(seconds=give_up)
        self._zone = zone
        self._on_event = on_event or (lambda event: None)
        self._seen = {path for path, _, _ in self._clips()}
        self._pending = {}
        self._expect_until = None
        self._wake = threading.Event()
        self._stop = threading.Event()

    def expect_clip(self, now=None):
        """OBS was just asked for a clip: look every second for EXPECT_SECONDS, then report 'missing' if none came."""
        self._expect_until = (now or datetime.now(timezone.utc)) + timedelta(seconds=EXPECT_SECONDS)
        self._wake.set()

    def stop(self):
        self._stop.set()
        self._wake.set()

    def run_forever(self):
        while not self._stop.is_set():
            self._wake.wait(EXPECT_POLL_SECONDS if self._expect_until else RETRY_SECONDS)
            self._wake.clear()
            if self._stop.is_set():
                return
            try:
                self.poll(datetime.now(timezone.utc))
            except Exception:
                log.exception('clip naming poll failed; trying again in %d s', RETRY_SECONDS)

    def poll(self, now):
        """Picks up new clips and names every pending one whose tracks are known by now."""
        for path, source, saved_at in self._clips():
            if path not in self._seen:
                self._seen.add(path)
                self._pending[path] = PendingClip(source, saved_at, first_seen=now)
                self._expect_until = None
                log.info('new clip %s; naming it once rekordbox has logged its tracks', path.name)
                self._on_event({'state': 'saved', 'file': path.name})
        if self._expect_until is not None and now >= self._expect_until:
            self._expect_until = None
            log.warning('OBS was asked for a clip %d s ago and none was written', EXPECT_SECONDS)
            self._on_event({'state': 'missing', 'file': None})
        for path, clip in list(self._pending.items()):
            if self._try(path, clip, now):
                del self._pending[path]

    def _clips(self):
        for source in self._sources:
            try:
                entries = sorted(source.folder.iterdir())
            except OSError:
                continue
            for path in entries:
                saved_at = clip_saved_at(path.name, source.prefix, self._zone)
                if saved_at is not None and path.is_file():
                    yield path, source, saved_at

    def _try(self, path, clip, now):
        """Names one clip if it can; True once the clip needs no more polls."""
        try:
            size = path.stat().st_size
        except FileNotFoundError:
            log.info('%s is gone; not naming it', path.name)
            return True
        still, clip.size = size == clip.size, size
        gave_up = now >= clip.first_seen + self._give_up
        if not gave_up and (not still or now < clip.saved_at + self._lag):
            return False
        window_start = clip.saved_at - timedelta(seconds=clip.source.seconds)
        try:
            plays = self._read_plays(window_start - LOOKBACK, now)
        except HistoryUnavailable as error:
            if not clip.warned:
                log.warning('rekordbox history unreadable for %s (%s); retrying', path.name, error)
                clip.warned = True
            plays = []
        heard = overlapping_plays(window_start, clip.saved_at, plays, self._lag)
        if heard:
            return self._rename(path, clip, named_plays(heard, plays)) or gave_up
        if gave_up:
            log.warning('no rekordbox track found for %s; name left unchanged', path.name)
            self._on_event({'state': 'unnamed', 'file': path.name})
        return gave_up

    def _rename(self, path, clip, plays):
        stem = reel_stem(clip.saved_at, plays, stem_limit(path.parent, path.suffix))
        target = path.with_name(free_stem(path.parent, stem, path.suffix) + path.suffix)
        try:
            path.rename(target)
        except OSError as error:
            log.info('%s still in use (%s); retrying', path.name, error)
            return False
        log.info('%s -> %s', path.name, target.name)
        self._on_event({'state': 'named', 'file': target.name})
        return True


def start_clip_namer(sources=CLIP_SOURCES, db_path=REKORDBOX_DB, on_event=None):
    """Starts naming clips on a daemon thread and returns the ClipNamer; without pyrekordbox prints one line, None."""
    try:
        read_plays = rekordbox_reader(db_path)
    except ImportError as error:
        print(f'Clip naming off: {error.name or error} is not installed '
              f'(python -m pip install -r requirements.txt).', file=sys.stderr, flush=True)
        return None
    namer = ClipNamer(sources, read_plays, on_event=on_event)
    threading.Thread(target=namer.run_forever, name='clip-namer', daemon=True).start()
    return namer
