#!/usr/bin/env bash
set -euo pipefail
umask 077
app=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
sdk=${ANDROID_HOME:?Set ANDROID_HOME to an Android SDK with platform and build tools 35}
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
output=${1:-"$app/dist/assistant.apk"}
key=${ASSISTANT_ANDROID_KEYSTORE:?Set ASSISTANT_ANDROID_KEYSTORE to a private APK signing keystore}
build=$(mktemp -d)
trap 'python3 -c '\''import shutil,sys; shutil.rmtree(sys.argv[1])'\'' "$build"' EXIT
mkdir -p "$build"/{classes,dex,generated,assets} "$(dirname -- "$output")"
cp -R -- "$app/res" "$build/res"
mkdir "$build/res/drawable-nodpi"
cp -- "$app/../../assets/assistant-logo.png" "$build/res/drawable-nodpi/assistant_logo.png"
mkdir "$build/res/font"
cp -- "$app/../../assets/fonts/"*.ttf "$build/res/font/"
mkdir "$build/assets/licenses"
cp -- "$app/../../assets/fonts/"*-OFL.txt "$build/assets/licenses/"
python3 "$app/theme-resources.py" "$app/../../assets/assistant-theme.css" "$build/res"
if [[ -n ${ASSISTANT_ANDROID_ORIGIN:-} ]]; then
  printf '%s\n' "$ASSISTANT_ANDROID_ORIGIN" > "$build/assets/default-origin"
fi
if [[ -n ${ASSISTANT_ANDROID_TEST_CERT:-} ]]; then
  : "${ASSISTANT_ANDROID_ORIGIN:?A test certificate requires an explicit HTTPS origin}"
  openssl x509 -in "$ASSISTANT_ANDROID_TEST_CERT" -outform DER -out "$build/assets/local-server.der"
fi
"$tools/aapt2" compile --dir "$build/res" -o "$build/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest "$app/AndroidManifest.xml" --java "$build/generated" \
  -A "$build/assets" -o "$build/resources.apk" "$build/resources.zip"
mapfile -d '' sources < <(find "$app/src" "$build/generated" -name '*.java' -print0)
javac -encoding UTF-8 --release 11 -classpath "$platform" -d "$build/classes" "${sources[@]}"
jar --create --file "$build/classes.jar" -C "$build/classes" .
"$tools/d8" --lib "$platform" --min-api 29 --output "$build/dex" "$build/classes.jar"
(
  cd "$build/dex"
  zip -q -j "$build/resources.apk" classes.dex
)
"$tools/zipalign" -f 4 "$build/resources.apk" "$build/aligned.apk"
"$tools/apksigner" sign --ks "$key" --ks-key-alias assistant \
  --ks-pass env:ASSISTANT_ANDROID_KEYSTORE_PASSWORD --out "$output" "$build/aligned.apk"
"$tools/apksigner" verify --verbose "$output"
sha256sum "$output"
