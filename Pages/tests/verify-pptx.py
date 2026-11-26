from sys import argv
from xml.etree import ElementTree as ET
from zipfile import ZipFile

NS = {
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
}

expected = [
    ["企业通信拼接验收", "样例客户甲", "2026-11-26"],
    ["PART 01", "服务客户"],
    ["全厂商通道", "03 / 05"],
    ["服务客户", "金融通信政企", "04 / 05"],
    ["THANKS"],
]

with ZipFile(argv[1]) as package:
    deck = ET.fromstring(package.read("ppt/presentation.xml"))
    assert len(deck.findall("p:sldIdLst/p:sldId", NS)) == len(expected)
    size = deck.find("p:sldSz", NS)
    assert int(size.get("cx")) * 9 == int(size.get("cy")) * 16

    for i, markers in enumerate(expected, start=1):
        slide = ET.fromstring(package.read(f"ppt/slides/slide{i}.xml"))
        text_shapes = slide.findall(".//p:sp/p:txBody", NS)
        text = "".join(run.text or "" for shape in text_shapes for run in shape.findall(".//a:t", NS))
        assert text_shapes, f"Slide {i} lacks native text boxes"
        for marker in markers:
            assert marker.upper() in text.upper(), f"Slide {i} is missing native text: {marker!r}"
        if i == 2:
            assert "01" in [run.text for shape in text_shapes for run in shape.findall(".//a:t", NS)]
        assert slide.findall(".//p:pic", NS), f"Slide {i} lacks its visual background"
        print(f"Slide {i}: {len(text_shapes)} native text boxes")
