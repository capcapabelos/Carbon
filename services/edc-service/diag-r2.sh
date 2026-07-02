#!/usr/bin/env bash
set -uo pipefail
cd "$(dirname "$0")"
ENVFILE="${ENVFILE:-../ml-runner/.env.lakehouse}"
get(){ grep -E "^$1=" "$ENVFILE"|head -1|cut -d= -f2-|tr -d '"'|tr -d "'"; }
EP=$(get LAKEHOUSE_S3_ENDPOINT); K=$(get LAKEHOUSE_S3_ACCESS_KEY_ID); S=$(get LAKEHOUSE_S3_SECRET_ACCESS_KEY)
R=$(get LAKEHOUSE_S3_REGION); R=${R:-auto}
WH=$(get LAKEHOUSE_WAREHOUSE); B=$(printf '%s' "$WH"|sed -E 's#^s3://##; s#/.*##')
run(){ docker run --rm -e AWS_ACCESS_KEY_ID="$K" -e AWS_SECRET_ACCESS_KEY="$S" -e AWS_DEFAULT_REGION="$R" amazon/aws-cli "$@" --endpoint-url "$EP" 2>&1; }

echo "== warehouse (bucket enmascarado) =="; printf '%s\n' "$WH" | sed -E "s#$B#<bucket>#g"
echo; echo "== transfer response (campos no-secretos) =="
grep -oE '"(state|edc:state|bucketName|keyName|objectName|type|errorDetail|@type)"[[:space:]]*:[[:space:]]*"[^"]*"' out/r2-transfer-last.json 2>/dev/null | sed -E "s#$B#<bucket>#g" | head -20
echo; echo "== ls s3://<bucket>/dataspace-inbox/ (recursive) =="; run s3 ls "s3://$B/dataspace-inbox/" --recursive
echo; echo "== ls s3://<bucket>/ (top-level prefixes) =="; run s3 ls "s3://$B/" | head -30
