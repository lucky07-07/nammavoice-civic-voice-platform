"""Render both deck deliverables and check that the PDF contains the editable copy."""

import re
from pathlib import Path

import pymupdf
from PIL import Image, ImageDraw
from pptx import Presentation

SUBMISSION = Path(__file__).resolve().parents[1]
WORK = SUBMISSION / ".work" / "deck"
PPTX = SUBMISSION / "nammavoice-pitch-deck.pptx"
PDF = SUBMISSION / "nammavoice-pitch-deck.pdf"


def normalise(value):
    return re.sub(r"\s+", " ", value).strip().casefold()


def check():
    WORK.mkdir(parents=True, exist_ok=True)
    source = Presentation(PPTX)
    previews = []
    extracted = []
    with pymupdf.open(PDF) as pdf:
        assert len(pdf) == len(source.slides) == 10, "Expected ten pages and slides"
        for i, (slide, page) in enumerate(zip(source.slides, pdf), 1):
            text = page.get_text()
            extracted.append(text)
            normalised = normalise(text)
            for shape in slide.shapes:
                if shape.has_text_frame and shape.text.strip():
                    assert normalise(shape.text) in normalised, (i, shape.text)
            for block in page.get_text("dict")["blocks"]:
                if "lines" not in block:
                    continue
                for line in block["lines"]:
                    for span in line["spans"]:
                        rect = pymupdf.Rect(span["bbox"])
                        assert page.rect.contains(rect), (i, span["text"], rect)
            pix = page.get_pixmap(matrix=pymupdf.Matrix(1.35, 1.35), alpha=False)
            filename = WORK / f"pdf-{i:02d}.png"
            pix.save(filename)
            previews.append(filename)
        for i in (0, 9):
            assert "NAMMAVOICE HOMEPAGE" in extracted[i], f"Missing homepage label on page {i + 1}"
            assert any(link.get("uri") == "https://nammavoice-bengaluru.vercel.app"
                       for link in pdf[i].get_links()), f"Missing homepage link on page {i + 1}"
        assert "NammaVoice Homepage" in extracted[3], "Missing dedicated homepage slide"
        assert pdf[3].get_images(), "Missing screenshot on homepage slide"
        assert any(link.get("uri") == "https://nammavoice-bengaluru.vercel.app"
                   for link in pdf[3].get_links()), "Missing link on homepage slide"
        links = [link.get("uri", "") for page in pdf for link in page.get_links()]

    questions = {
        "Who needs it, and why?": ("speak kannada", "resident welfare associations", "8.44 million"),
        "How does the product help?": ("trackable ticket", "within 30 m", "civic desk"),
        "What does it use, cost, and fall back to?": ("bodhan indic-transcribe", "gemma 4 31b",
            "model context protocol", "deterministic", "inr 145"),
        "How will it reach users and continue?": ("90-day bengaluru pilot", "whatsapp",
            "paid onboarding", "keep reporting free"),
    }
    whole_deck = normalise(" ".join(extracted))
    for question, keywords in questions.items():
        missing = [term for term in keywords if term not in whole_deck]
        assert not missing, (question, missing)
        print(question, "OK")
    for address in ("niti.gov.in", "console.bodhan.ai", "openrouter.ai", "vercel.com/docs",
                    "nammavoice-bengaluru.vercel.app", "github.com/lucky07-07"):
        assert any(address in uri for uri in links), f"Missing clickable reference: {address}"
    (WORK / "extract.txt").write_text("\n\f\n".join(extracted), encoding="utf-8")

    width, height = 600, 338
    contact = Image.new("RGB", (2 * (width + 24), 5 * (height + 34)), "#DFE2D9")
    draw = ImageDraw.Draw(contact)
    for i, filename in enumerate(previews):
        with Image.open(filename) as page_image:
            page_image.thumbnail((width, height), Image.Resampling.LANCZOS)
            x = 12 + i % 2 * (width + 24)
            y = 12 + i // 2 * (height + 34)
            contact.paste(page_image, (x, y))
            draw.text((x, y + height + 5), f"Slide {i + 1}", fill="#182A23")
    contact.save(WORK / "pdf-contact.png")
    print(f"Validated 10 slides, text parity, page bounds, and {len(links)} embedded PDF links.")


if __name__ == "__main__":
    check()
