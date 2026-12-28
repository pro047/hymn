"""Memory, decoders and concurrency of the conti PDF (score-image-safety US-1, US-3)."""

import os
import subprocess
import sys
import threading
import time
from datetime import date, timedelta
from io import BytesIO

import pytest
from PIL import Image, ImageOps

from account_helpers import legacy_signup
from app.deps import get_object_reader
from app.main import app
from app.services import conti as conti_service
from app.services.conti import ContiEntry, ContiFileNotAnImage, render_entries
from app.services.conti_pdf import blank_slot_image, render_conti_pdf
from app.utils.s3 import ObjectNotReadable
from song_helpers import library_song

MB = 1024 * 1024
DAY = date(2027, 1, 3)
BUSY_MESSAGE = "다른 PDF를 만드는 중입니다. 잠시 후 다시 시도해 주세요."


def _texture(size=(601, 907)) -> Image.Image:
    """Detail in every channel, so a changed resample or a shifted strip shows."""
    ramp = Image.linear_gradient("L")
    noise = Image.effect_noise((97, 131), 90)
    return Image.merge(
        "RGB",
        (noise.resize(size), ramp.resize(size), ramp.rotate(90).resize(size)),
    )


def _alpha(size=(601, 907)) -> Image.Image:
    """Every level from clear to opaque, across the strips."""
    return Image.linear_gradient("L").resize(size)


def _encode(image: Image.Image, fmt: str, **options) -> bytes:
    buffer = BytesIO()
    image.save(buffer, fmt, **options)
    return buffer.getvalue()


def _exif(orientation: int) -> bytes:
    exif = Image.Exif()
    exif[274] = orientation
    return exif.tobytes()


def _old_flatten(image: Image.Image) -> Image.Image:
    """The conversion as it was before this change, kept as the reference."""
    if image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info):
        rgba = image.convert("RGBA")
        canvas = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        return Image.alpha_composite(canvas, rgba).convert("RGB")
    return image.convert("RGB")


def _old_pdf(raws: list[bytes | None], breaks: list[bool]) -> bytes:
    images = [
        blank_slot_image() if raw is None else _old_flatten(ImageOps.exif_transpose(Image.open(BytesIO(raw))))
        for raw in raws
    ]
    return render_conti_pdf(images, breaks)


def _new_pdf(raws: list[bytes | None], breaks: list[bool]) -> bytes:
    entries = [
        ContiEntry(
            score_id=str(n),
            title=f"곡{n}",
            file_uri=None if raw is None else f"scores/t/{n}.png",
            starts_new_page=starts,
            is_blank=raw is None,
        )
        for n, (raw, starts) in enumerate(zip(raws, breaks, strict=True))
    ]
    payloads = {entry.file_uri: raw for entry, raw in zip(entries, raws, strict=True)}
    return render_entries(entries, team_id="t", week_of=DAY, read_object=payloads.__getitem__)


def _opaque_rgba() -> Image.Image:
    image = _texture().convert("RGBA")
    image.putalpha(255)
    return image


def _translucent(mode: str) -> Image.Image:
    image = _texture().convert(mode)
    image.putalpha(_alpha())
    return image


def _palette_png(alphas: bytes) -> bytes:
    return _encode(_texture().quantize(64), "PNG", transparency=alphas)


OPAQUE = {
    "jpg": lambda: _encode(_texture(), "JPEG"),
    "jpg-gray": lambda: _encode(_texture().convert("L"), "JPEG"),
    "jpg-cmyk": lambda: _encode(_texture().convert("CMYK"), "JPEG"),
    "png-rgb": lambda: _encode(_texture(), "PNG"),
    "png-rgba": lambda: _encode(_opaque_rgba(), "PNG"),
    "png-gray": lambda: _encode(_texture().convert("L"), "PNG"),
    "png-1bit": lambda: _encode(_texture().convert("1"), "PNG"),
    "png-palette": lambda: _encode(_texture().quantize(64), "PNG"),
    "gif": lambda: _encode(_texture().quantize(64), "GIF"),
    "gif-animated": lambda: _encode(
        _texture().quantize(64), "GIF", save_all=True, append_images=[Image.new("P", (601, 907))]
    ),
    "webp": lambda: _encode(_texture(), "WEBP", lossless=True),
    "wide": lambda: _encode(_texture((1700, 300)), "PNG"),
    "tiny": lambda: _encode(_texture((40, 57)), "PNG"),
    **{
        f"exif-{n}": lambda n=n: _encode(_texture(), "JPEG", exif=_exif(n)) for n in range(1, 9)
    },
}
TRANSLUCENT = {
    "png-rgba": lambda: _encode(_translucent("RGB"), "PNG"),
    "png-la": lambda: _encode(_translucent("L"), "PNG"),
    "png-palette": lambda: _palette_png(bytes(range(0, 256, 4))),
    "png-rgba-rotated": lambda: _encode(_translucent("RGB"), "PNG", exif=_exif(6)),
    "webp": lambda: _encode(_translucent("RGB"), "WEBP", lossless=True),
    "gif": lambda: _encode(_texture().quantize(64), "GIF", transparency=3),
}


# AC-3
@pytest.mark.parametrize("name", OPAQUE)
def test_an_opaque_sheet_should_render_exactly_as_before(name):
    raw = OPAQUE[name]()

    assert _new_pdf([raw], [False]) == _old_pdf([raw], [False])


# AC-3
def test_pages_breaks_and_blanks_should_render_exactly_as_before():
    # Arrange
    raws = [OPAQUE["jpg"](), None, OPAQUE["gif"](), OPAQUE["wide"](), None, OPAQUE["exif-6"]()]
    breaks = [False, True, False, False, True, False]

    # Act & Assert
    assert _new_pdf(raws, breaks) == _old_pdf(raws, breaks)


# AC-4
@pytest.mark.parametrize("name", TRANSLUCENT)
def test_a_translucent_sheet_should_blend_onto_white_exactly_as_before(name):
    raw = TRANSLUCENT[name]()

    assert _new_pdf([raw], [False]) == _old_pdf([raw], [False])


# AC-4: the reference above is a copy of the old code; this one is the value.
def test_clear_pixels_should_become_white_and_half_clear_ones_half_way():
    # Arrange — black under every alpha, taller than one strip
    height = conti_service.FLATTEN_STRIP_ROWS * 2 + 7
    image = Image.new("RGBA", (3, height), (0, 0, 0, 0))
    image.paste((0, 0, 0, 255), (1, 0, 2, height))
    image.paste((0, 0, 0, 128), (2, 0, 3, height))

    # Act
    flat = conti_service._flatten_onto_white(image)

    # Assert
    assert (flat.mode, flat.size) == ("RGB", (3, height))
    rows = {tuple(flat.getpixel((x, y)) for x in range(3)) for y in range(height)}
    assert rows == {((255, 255, 255), (0, 0, 0), (127, 127, 127))}


# --- memory ------------------------------------------------------------------

# A process of its own: ru_maxrss never goes down, so one test's peak would hide
# the next one's. The small render first loads the codecs, leaving only the
# sheets in the difference.
MEASURE = """
import resource, sys
from datetime import date
from app.services.conti import ContiEntry, render_entries

big, small, count = sys.argv[1], sys.argv[2], int(sys.argv[3])

def render(path, count):
    def read(key):
        with open(path, "rb") as file:
            return file.read()
    entries = [ContiEntry(score_id=str(n), title="t", file_uri="scores/x.png") for n in range(count)]
    pdf = render_entries(entries, team_id="t", week_of=date(2027, 1, 3), read_object=read)
    assert pdf.startswith(b"%PDF")

def peak():
    if sys.platform == "darwin":
        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    # Not ru_maxrss: on Linux it starts at the peak of the pytest that spawned us.
    with open("/proc/self/status") as status:
        return next(int(line.split()[1]) * 1024 for line in status if line.startswith("VmHWM:"))

render(small, 1)
before = peak()
render(big, count)
print(peak() - before)
"""


def _peak_increase(big, small, count: int) -> int:
    result = subprocess.run(
        [sys.executable, "-c", MEASURE, str(big), str(small), str(count)],
        env={**os.environ, "PYTHONPATH": os.path.join(os.path.dirname(__file__), "..", "src")},
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, result.stderr
    return int(result.stdout.strip().splitlines()[-1])


@pytest.fixture(scope="module")
def sheets(tmp_path_factory):
    folder = tmp_path_factory.mktemp("sheets")
    ramp = Image.linear_gradient("L")
    channels = [ramp.rotate(90 * n).resize((5000, 7000)) for n in range(3)]
    paths = {name: folder / f"{name}.png" for name in ("rgb", "rgba", "small", "small-rgba")}
    rgb = Image.merge("RGB", channels)
    rgb.save(paths["rgb"], compress_level=1)
    rgb.putalpha(channels[0])
    rgb.save(paths["rgba"], compress_level=1)
    _texture((50, 70)).save(paths["small"])
    _texture((50, 70)).convert("RGBA").save(paths["small-rgba"])
    return paths


# AC-1
def test_eight_large_sheets_should_need_little_more_memory_than_one(sheets):
    # Act
    one = _peak_increase(sheets["rgb"], sheets["small"], 1)
    eight = _peak_increase(sheets["rgb"], sheets["small"], 8)

    # Assert — the floor proves the sheet really was decoded at full size
    assert one > 100 * MB
    assert eight - one <= 64 * MB, f"one={one / MB:.0f}MB eight={eight / MB:.0f}MB"


# AC-2
def test_a_large_sheet_with_alpha_should_stay_under_400mb(sheets):
    increase = _peak_increase(sheets["rgba"], sheets["small-rgba"], 1)

    assert 100 * MB < increase <= 400 * MB, f"{increase / MB:.0f}MB"


# --- decoders ----------------------------------------------------------------


# AC-13
@pytest.mark.parametrize("fmt", ["TIFF", "BMP", "PPM", "ICO", "JPEG2000"])
def test_another_format_named_png_should_not_be_decoded(fmt):
    raw = _encode(_texture((64, 64)), fmt)

    with pytest.raises(ContiFileNotAnImage):
        _new_pdf([raw], [False])


# AC-14
def test_a_multi_picture_jpeg_should_render_its_first_picture():
    # Arrange
    first = _texture()
    raw = _encode(first, "MPO", save_all=True, append_images=[Image.new("RGB", first.size, "red")])
    assert Image.open(BytesIO(raw)).format == "MPO"

    # Act & Assert
    assert _new_pdf([raw], [False]) == _old_pdf([raw], [False]) == _new_pdf([_encode(first, "JPEG")], [False])


# --- the route: queue and rate limit -----------------------------------------

SIGNUP = {
    "name": "leader",
    "email": "pdf-safety@example.com",
    "password": "Password1",
    "church": "Pdf Safety Church",
    "church_address": "Seoul",
    "agreed_terms": True,
}


def _day(n: int) -> str:
    return (date.today() + timedelta(days=7 * n)).isoformat()


class GatedReader:
    """Serves one small PNG; the gated key blocks until released, then may fail."""

    def __init__(self) -> None:
        self.keys: list[str] = []
        self.gated: str | None = None
        self.fail_gated = False
        self.entered = threading.Event()
        self.release = threading.Event()
        self.payload = _encode(_texture((60, 80)), "PNG")

    def __call__(self, key: str) -> bytes:
        self.keys.append(key)
        if key == self.gated:
            self.entered.set()
            assert self.release.wait(20)
            if self.fail_gated:
                raise ObjectNotReadable(key)
        return self.payload


@pytest.fixture()
def reader():
    stub = GatedReader()
    app.dependency_overrides[get_object_reader] = lambda: stub
    yield stub
    stub.release.set()
    app.dependency_overrides.pop(get_object_reader, None)


@pytest.fixture()
def leader(client):
    founded = legacy_signup(client, SIGNUP)
    assert founded.status_code == 201, founded.text
    return {
        "headers": {"Authorization": f"Bearer {founded.json()['tokens']['access_token']}"},
        "team_id": founded.json()["user"]["team_id"],
    }


def _file_song(client, leader, title: str, day: str) -> str:
    song = library_song(client, leader["headers"], title=title)
    placed = client.post(f"/songs/{song['song_id']}/usages", json={"week_of": day}, headers=leader["headers"])
    assert placed.status_code == 200, placed.text
    return song["file_uri"]


class Call(threading.Thread):
    """One PDF request in the background."""

    def __init__(self, client, leader, day: str) -> None:
        super().__init__(daemon=True)
        self._request = lambda: client.get(f"/weeks/{day}/pdf", headers=leader["headers"])
        self.response = None
        self.start()

    def run(self) -> None:
        self.response = self._request()

    def result(self):
        self.join(20)
        assert self.response is not None, "the request never finished"
        return self.response


# AC-5
@pytest.mark.parametrize("first_fails", [False, True], ids=["first-succeeds", "first-fails"])
def test_a_second_pdf_should_wait_for_the_first_and_then_be_made(client, leader, reader, first_fails):
    # Arrange — the first build is stopped inside its file read
    first_key = _file_song(client, leader, "첫 곡", _day(1))
    second_key = _file_song(client, leader, "둘째 곡", _day(2))
    reader.gated, reader.fail_gated = first_key, first_fails
    first = Call(client, leader, _day(1))
    assert reader.entered.wait(10)

    # Act
    second = Call(client, leader, _day(2))
    time.sleep(0.7)

    # Assert — the second has not touched its file while the first is running
    assert reader.keys == [first_key]
    assert second.is_alive()
    reader.release.set()
    assert first.result().status_code == (502 if first_fails else 200)
    assert second.result().status_code == 200, second.response.text
    assert reader.keys == [first_key, second_key]


# D:3
def test_a_pdf_that_waited_too_long_should_get_503_and_work_again_later(client, leader, reader, monkeypatch):
    # Arrange
    monkeypatch.setattr(conti_service, "PDF_WAIT_SECONDS", 0.05)
    first_key = _file_song(client, leader, "첫 곡", _day(1))
    _file_song(client, leader, "둘째 곡", _day(2))
    reader.gated = first_key
    first = Call(client, leader, _day(1))
    assert reader.entered.wait(10)

    # Act
    refused = client.get(f"/weeks/{_day(2)}/pdf", headers=leader["headers"])
    reader.release.set()
    first_response = first.result()
    retried = client.get(f"/weeks/{_day(2)}/pdf", headers=leader["headers"])

    # Assert
    assert (refused.status_code, refused.json()) == (503, {"detail": BUSY_MESSAGE})
    assert first_response.status_code == 200
    assert retried.status_code == 200, retried.text


# D:3
def test_the_wait_should_be_thirty_seconds():
    assert conti_service.PDF_WAIT_SECONDS == 30


# AC-13: the answer the leader sees
def test_a_tiff_named_png_should_answer_the_existing_409(client, leader, reader):
    # Arrange
    _file_song(client, leader, "티프 곡", _day(1))
    reader.payload = _encode(_texture((64, 64)), "TIFF")

    # Act
    response = client.get(f"/weeks/{_day(1)}/pdf", headers=leader["headers"])

    # Assert
    assert response.status_code == 409, response.text
    assert response.json()["detail"] == "이미지가 아닌 악보 파일이 있어 콘티를 만들 수 없습니다: 티프 곡"


# AC-6
def test_the_pdf_limit_should_be_shared_by_every_date_and_the_team_path(client, leader, reader):
    # Arrange — ten requests, each its own date, on alternating mounts
    def get(n: int):
        prefix = f"/teams/{leader['team_id']}" if n % 2 else ""
        return client.get(f"{prefix}/weeks/{_day(n)}/pdf", headers=leader["headers"])

    allowed = [get(n).status_code for n in range(10)]

    # Act
    blocked = [get(10).status_code, get(11).status_code]

    # Assert — 404: those days are empty, which still counts
    assert allowed == [404] * 10
    assert blocked == [429, 429]
