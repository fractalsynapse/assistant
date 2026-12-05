"""Package the same visual tokens used by the web and mockup into Android resources."""
import re
import sys
from pathlib import Path

css = Path(sys.argv[1]).read_text(encoding="utf-8")
resources = Path(sys.argv[2])
colors = re.findall(r"--([a-z-]+): light-dark\((#[0-9A-F]{6}), (#[0-9A-F]{6})\);", css)
required = {"canvas", "surface", "subtle", "ink", "muted", "line", "control", "primary",
            "on-primary", "focus", "selected", "attention", "attention-tint", "error"}
if not required.issubset(role for role, _, _ in colors):
    raise SystemExit("The Assistant theme is missing an Android color role")
for qualifier, palette in [("values", 1), ("values-night", 2)]:
    target = resources / qualifier
    target.mkdir(exist_ok=True)
    light = str(qualifier == "values").lower()
    tags = [f'    <bool name="assistant_light_bars">{light}</bool>']
    for color in colors:
        name = "assistant_" + color[0].replace("-", "_")
        tags.append(f'    <color name="{name}">{color[palette]}</color>')
    (target / "assistant_colors.xml").write_text(
        "<resources>\n" + "\n".join(tags) + "\n</resources>\n", encoding="utf-8")
