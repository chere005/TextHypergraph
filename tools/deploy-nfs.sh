#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"

host=ssh.nyc1.nearlyfreespeech.net
bundle=$(mktemp -d)
stage=
cleanup() {
  rm -rf "$bundle"
  if [ -n "$stage" ]; then
    ssh -o BatchMode=yes "$host" rm -rf "$stage"
  fi
}
trap cleanup EXIT

git archive HEAD:dist > "$bundle/site.tar"
mkdir "$bundle/site"
tar -xf "$bundle/site.tar" -C "$bundle/site"
test -f "$bundle/site/.htaccess"
test -f "$bundle/site/data/bible/hypergraph.jsonl.gz"

stage=$(ssh -o BatchMode=yes "$host" 'mktemp -d /home/protected/text-stage.XXXXXXXX')
suffix=${stage#/home/protected/text-stage.}
if [ "$suffix" = "$stage" ] || [ "${#suffix}" -ne 8 ]; then stage=; exit 1; fi
case "$suffix" in
  *[!A-Za-z0-9]*) stage=; exit 1 ;;
esac
rsync -rptz -e 'ssh -o BatchMode=yes' "$bundle/site/" "$host:$stage/"

ssh -o BatchMode=yes "$host" sh -s -- "$stage" <<'REMOTE'
set -eu
stage=$1
live=/home/public/text
test -s "$stage/index.html"
test -s "$stage/collections.mjs"
test -s "$stage/data/bible/hypergraph.jsonl.gz"
chmod 755 "$stage"

backup=
if [ -e "$live" ]; then
  test -d "$live" && test ! -L "$live"
  backup=$(mktemp -d /home/protected/text-previous.XXXXXXXX)
  mv "$live" "$backup/site"
fi
if ! mv "$stage" "$live"; then
  if [ -n "$backup" ]; then mv "$backup/site" "$live"; fi
  exit 1
fi
REMOTE
stage=

for asset in '' patterns.html collections.html occurrence-size.mjs data/samples.json; do
  curl --fail --silent --show-error --max-time 20 -o /dev/null "https://seancheren.com/text/$asset"
done
