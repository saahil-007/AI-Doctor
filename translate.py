import urllib.request
import urllib.parse
import json
import logging
import re
import time

# Set up logging
logger = logging.getLogger(__name__)

MAX_GOOGLE_CHUNK_CHARS = 1800
MAX_MYMEMORY_CHUNK_CHARS = 400


def _translate_google_chunk(chunk: str, target_language: str, source_language: str = "en") -> str | None:
    """Translate a chunk using Google Translate public endpoint via POST (no URL length limit)."""
    stripped = chunk.strip()
    if not stripped:
        return chunk

    url = "https://translate.googleapis.com/translate_a/single"
    params = urllib.parse.urlencode({
        "client": "gtx",
        "sl": source_language or "auto",
        "tl": target_language,
        "dt": "t",
        "q": stripped,
    }).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=params,
        headers={
            "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            "User-Agent": "Mozilla/5.0",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            data = json.loads(response.read().decode("utf-8"))
        if isinstance(data, list) and data and isinstance(data[0], list):
            translated_parts = [part[0] for part in data[0] if isinstance(part, list) and part and part[0]]
            if translated_parts:
                return "".join(translated_parts)
    except Exception as e:
        logger.warning(f"Google Translate chunk error: {str(e)}")
    return None


def _translate_mymemory_chunk(chunk: str, target_language: str, source_language: str = "en") -> str:
    """Translate a single chunk (<= MAX_MYMEMORY_CHUNK_CHARS) using MyMemory API with retry."""
    stripped = chunk.strip()
    if not stripped:
        return chunk

    encoded_text = urllib.parse.quote(stripped)
    url = (
        f"https://api.mymemory.translated.net/get"
        f"?q={encoded_text}&langpair={source_language}|{target_language}&de=example@example.com"
    )

    for attempt in range(2):
        try:
            with urllib.request.urlopen(url, timeout=30) as response:
                data = json.loads(response.read().decode("utf-8"))

            if data.get("responseStatus") == 200 and data.get("responseData"):
                translated = data["responseData"].get("translatedText", stripped)
                if "QUERY LENGTH LIMIT EXCEEDED" not in translated.upper():
                    return translated
                logger.warning("MyMemory reported length limit on chunk")
                return chunk

            logger.error(f"MyMemory API error for chunk: {data}")
        except Exception as e:
            logger.error(f"MyMemory chunk error (attempt {attempt + 1}): {str(e)}")
        if attempt == 0:
            time.sleep(0.3)

    return chunk


def _split_long_line(line: str, max_len: int) -> list[str]:
    """Split a single line exceeding max_len into sentence/word chunks."""
    if len(line) <= max_len:
        return [line]

    sentences = re.split(r"(?<=[.!?])\s+", line)
    chunks: list[str] = []
    current = ""

    for sentence in sentences:
        if len(sentence) > max_len:
            if current:
                chunks.append(current)
                current = ""
            words = sentence.split(" ")
            word_chunk = ""
            for word in words:
                candidate = f"{word_chunk} {word}".strip() if word_chunk else word
                if len(candidate) <= max_len:
                    word_chunk = candidate
                else:
                    if word_chunk:
                        chunks.append(word_chunk)
                    word_chunk = word
            if word_chunk:
                chunks.append(word_chunk)
        else:
            candidate = f"{current} {sentence}".strip() if current else sentence
            if len(candidate) <= max_len:
                current = candidate
            else:
                if current:
                    chunks.append(current)
                current = sentence

    if current:
        chunks.append(current)

    return chunks


def _chunk_lines(text: str, max_len: int) -> list[tuple[str, str]]:
    """Group lines into ('blank', '') or ('text', chunk) segments <= max_len."""
    lines = text.split("\n")
    segments: list[tuple[str, str]] = []
    buffer_lines: list[str] = []
    buffer_len = 0

    def flush_buffer():
        nonlocal buffer_lines, buffer_len
        if buffer_lines:
            segments.append(("text", "\n".join(buffer_lines)))
            buffer_lines = []
            buffer_len = 0

    for line in lines:
        if not line.strip():
            flush_buffer()
            segments.append(("blank", ""))
            continue

        if len(line) > max_len:
            flush_buffer()
            for sub_chunk in _split_long_line(line, max_len):
                segments.append(("text", sub_chunk))
            continue

        added_len = len(line) + (1 if buffer_lines else 0)
        if buffer_len + added_len <= max_len:
            buffer_lines.append(line)
            buffer_len += added_len
        else:
            flush_buffer()
            buffer_lines.append(line)
            buffer_len = len(line)

    flush_buffer()
    return segments


def translate_text(text: str, target_language: str, source_language: str = "en") -> str:
    """Translate entire text to target language without truncation, preserving all lines."""
    try:
        if not text or target_language == source_language:
            return text

        # Primary: Google Translate POST endpoint in line-preserving chunks
        segments = _chunk_lines(text, MAX_GOOGLE_CHUNK_CHARS)
        output_lines: list[str] = []
        for kind, content in segments:
            if kind == "blank":
                output_lines.append("")
                continue

            translated = _translate_google_chunk(content, target_language, source_language)
            if translated is not None:
                output_lines.append(translated)
            else:
                # Fallback for this segment: MyMemory in smaller 400-char chunks
                sub_segments = _chunk_lines(content, MAX_MYMEMORY_CHUNK_CHARS)
                sub_out: list[str] = []
                for sub_kind, sub_content in sub_segments:
                    if sub_kind == "blank":
                        sub_out.append("")
                    else:
                        sub_out.append(_translate_mymemory_chunk(sub_content, target_language, source_language))
                output_lines.append("\n".join(sub_out))

        return "\n".join(output_lines)
    except Exception as e:
        logger.error(f"Translation error: {str(e)}")
        return text
