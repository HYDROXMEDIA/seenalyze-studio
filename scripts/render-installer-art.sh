#!/bin/sh
# Renders the SEENALYZE STUDIO installer artwork from build/source/:
# - build/dmg-background.png and @2x (macOS disk image window, 660 x 400) from dmg-background.svg;
# - build/installer/<scale>/*.bmp: Windows installer art, one folder per display scale (100, 125,
#   150, 175, 200 and 250 %). The installer is DPI-aware, picks the folder for the screen's scale
#   and lays its window out at that scale (build/installer.nsh).
#     hero.bmp                    500 x 160 picture from installer-hero.svg, with the app icon
#                                 (build/icon.png) embedded.
#     btn-<kind>-<w>x<h>.bmp      Anti-aliased button shapes: accent (purple pill), pill (dark
#                                 pill), round (dark, 8 px corners). The installer draws the
#                                 localized text on top as a native label.
#     field-<w>x<h>.bmp           The install-location field (dark, 8 px corners).
#     check-0..6.bmp              18 x 18 check box, frame 0 empty to frame 6 checked; the
#                                 installer steps through them to animate a change.
#     cap-left.bmp, cap-right.bmp Rounded ends of the 10 px progress bar (filled, track).
#   Sizes are logical pixels; each scale uses floor(size * scale / 100), the same rounding the
#   installer uses, and every picture is flattened onto the page colour without alpha (BMP3).
# Everything is rendered into a temporary folder first and copied into build/ only after every
# picture rendered, so a failed run keeps the previous pictures. The folder is removed on exit.
# Needs rsvg-convert and ImageMagick (brew install librsvg imagemagick).
set -eu
for tool in rsvg-convert magick awk python3; do
  command -v "$tool" >/dev/null || { echo "$tool is required (brew install librsvg imagemagick)" >&2; exit 1; }
done
root=$(cd "$(dirname "$0")/.." && pwd)
res="$root/build"
work=$(mktemp -d "${TMPDIR:-/tmp}/studio-installer-art.XXXXXX")
trap 'rm -rf "${work:?}"' EXIT INT TERM
ground="#050505"
page="#0B0B0C"
accent="#C9A6FF"
pill="#232327"
field="#17171A"
field_edge="#2C2C31"
check_edge="#4A4A50"
check_ink="#1E0B3D"
scales="100 125 150 175 200 250"

magick "$res/icon.png" -resize 240x240 "$work/icon.png"
for name in dmg-background installer-hero; do
  python3 -c 'import base64,sys; svg=open(sys.argv[1]).read(); icon=base64.b64encode(open(sys.argv[2],"rb").read()).decode(); open(sys.argv[3],"w").write(svg.replace("ICON_BASE64", icon))' \
    "$res/source/$name.svg" "$work/icon.png" "$work/$name.svg"
done
rsvg-convert -w 660 -h 400 "$work/dmg-background.svg" -o "$work/dmg-background.png"
rsvg-convert -w 1320 -h 800 "$work/dmg-background.svg" -o "$work/dmg-background@2x.png"

px() { echo $(( $1 * $2 / 100 )); }

# svg_to_bmp <svg file> <width> <height> <out.bmp>
svg_to_bmp() {
  rsvg-convert -w "$2" -h "$3" "$1" -o "$1.png"
  magick "$1.png" -background "$page" -alpha remove -alpha off -type TrueColor "BMP3:$4"
}

# shape <scale> <name> <w> <h> <radius: 0 = pill> <fill> [edge colour]
shape() {
  w=$(px "$3" "$1"); h=$(px "$4" "$1")
  if [ "$5" = 0 ]; then r=$(awk "BEGIN{print $h/2}"); else r=$(awk "BEGIN{print $5*$1/100}"); fi
  if [ -n "${7:-}" ]; then
    edge="stroke=\"$7\" stroke-width=\"$(awk "BEGIN{print $1/100}")\""
    inset=$(awk "BEGIN{print $1/200}")
  else
    edge=""; inset=0
  fi
  cat >"$work/s.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="$w" height="$h" viewBox="0 0 $w $h">
  <rect width="$w" height="$h" fill="$page"/>
  <rect x="$inset" y="$inset" width="$(awk "BEGIN{print $w-2*$inset}")" height="$(awk "BEGIN{print $h-2*$inset}")" rx="$r" ry="$r" fill="$6" $edge/>
</svg>
SVG
  svg_to_bmp "$work/s.svg" "$w" "$h" "$work/$1/$2.bmp"
}

# A colour between two #RRGGBB colours, t from 0 to 1.
mix() {
  awk -v a="$1" -v b="$2" -v t="$3" 'function h(s,i){return index("0123456789ABCDEF",substr(toupper(s),i,1))-1}
    function c(s,o){return h(s,o)*16+h(s,o+1)}
    BEGIN{printf "#%02X%02X%02X", c(a,2)+(c(b,2)-c(a,2))*t+0.5, c(a,4)+(c(b,4)-c(a,4))*t+0.5, c(a,6)+(c(b,6)-c(a,6))*t+0.5}'
}

for s in $scales; do
  mkdir -p "$work/$s"
  # Hero picture, flattened onto its own ground colour so the icon's transparent corners blend in.
  rsvg-convert -w "$(px 500 "$s")" -h "$(px 160 "$s")" "$work/installer-hero.svg" -o "$work/$s/hero.png"
  magick "$work/$s/hero.png" -background "$ground" -alpha remove -alpha off -type TrueColor "BMP3:$work/$s/hero.bmp"

  # Buttons and the field (sizes match the layout in build/installer.nsh).
  shape "$s" btn-accent-170x38 170 38 0 "$accent"
  shape "$s" btn-accent-190x38 190 38 0 "$accent"
  shape "$s" btn-accent-110x34 110 34 0 "$accent"
  shape "$s" btn-pill-100x34 100 34 0 "$pill"
  shape "$s" btn-round-100x32 100 32 8 "$pill"
  shape "$s" field-330x32 330 32 8 "$field" "$field_edge"

  # Progress bar ends: half of a 10 px pill each, the bar runs between them.
  ph=$(px 10 "$s"); pc=$((ph / 2))
  for side in left right; do
    if [ "$side" = left ]; then colour="$accent"; cx=$pc; else colour="$pill"; cx=0; fi
    cat >"$work/s.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="$pc" height="$ph" viewBox="0 0 $pc $ph">
  <rect width="$pc" height="$ph" fill="$page"/>
  <circle cx="$cx" cy="$(awk "BEGIN{print $ph/2}")" r="$(awk "BEGIN{print $ph/2}")" fill="$colour"/>
</svg>
SVG
    svg_to_bmp "$work/s.svg" "$pc" "$ph" "$work/$s/cap-$side.bmp"
  done

  # Check box frames: the box fills with the accent, then the tick draws itself (eased).
  cw=$(px 18 "$s")
  for k in 0 1 2 3 4 5 6; do
    t=$(awk "BEGIN{x=$k/6; print x*x*(3-2*x)}")
    tick=$(awk "BEGIN{x=($t-0.3)/0.7; if(x<0)x=0; print x}")
    fill=$(mix "$field" "$accent" "$t")
    edge=$(mix "$check_edge" "$accent" "$t")
    opacity=$(awk "BEGIN{print ($tick>0)?1:0}")
    offset=$(awk "BEGIN{print 11.6*(1-$tick)}")
    cat >"$work/s.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="$cw" height="$cw" viewBox="0 0 18 18">
  <rect width="18" height="18" fill="$page"/>
  <rect x="1.25" y="1.25" width="15.5" height="15.5" rx="4.75" fill="$fill" stroke="$edge" stroke-width="1.5"/>
  <path d="M5 9.4 L7.8 12.2 L13 6.6" fill="none" stroke="$check_ink" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
        stroke-dasharray="11.6" stroke-dashoffset="$offset" opacity="$opacity"/>
</svg>
SVG
    svg_to_bmp "$work/s.svg" "$cw" "$cw" "$work/$s/check-$k.bmp"
  done
  rm -f "$work/$s"/*.png
done

cp "$work/dmg-background.png" "$res/dmg-background.png"
cp "$work/dmg-background@2x.png" "$res/dmg-background@2x.png"
rm -rf "$res/installer"
mkdir -p "$res/installer"
for s in $scales; do cp -R "$work/$s" "$res/installer/$s"; done
echo "Wrote build/dmg-background.png, build/dmg-background@2x.png and build/installer/<scale>/*.bmp"
