"""Language boundaries shared by speech input and spoken replies."""
from unicodedata import name


def latin_text(text):
    return all('LATIN' in name(char, '') for char in text if char.isalpha())
