#!/bin/sh
set -eu
resources="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
web="$resources/public"
cache="$DERIVED_FILE_DIR/Tickets2ExportLibraries"
mkdir -p "$web" "$cache"
rsync -a --exclude vendor/ --delete "$SRCROOT/../public/" "$web/"
if [ "$PLATFORM_NAME" = iphonesimulator ] && [ "${TICKETS2_SMOKE_TEST:-NO}" = YES ]; then
    sed -i '' 's@https://tickets2.gonzortegasalas03.workers.dev@https://tickets2.invalid@g' "$web/iphone.js"
fi
mkdir -p "$web/vendor"

copy_library() {
    path="$1"
    expected="$2"
    name=${path##*/}
    cached="$cache/$expected-$name"
    if [ ! -f "$cached" ] || [ "$(git hash-object "$cached")" != "$expected" ]; then
        temp=$(mktemp "$cache/download.XXXXXX")
        if ! curl --fail --location --silent --show-error --retry 3 "https://cdnjs.cloudflare.com/ajax/libs/$path" -o "$temp" || [ "$(git hash-object "$temp")" != "$expected" ]; then
            rm -f "$temp"
            echo "No se pudo verificar $name" >&2
            exit 1
        fi
        mv "$temp" "$cached"
    fi
    cp "$cached" "$web/vendor/$name"
}
copy_library jszip/3.10.1/jszip.min.js ff4cfd5e8fdc49176c2d1d409afa897f40be01f4
copy_library jspdf/2.5.1/jspdf.umd.min.js a9781f1dc03f77453adf11c8be05105330fefadc
copy_library xlsx/0.18.5/xlsx.full.min.js 16e013fceefc689cabc5be352099199847a0e67f
