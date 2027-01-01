#!/usr/bin/env bash
SECRET="$(grep -E '^CRON_SECRET=' /opt/maxs/app.env | head -1 | cut -d= -f2- | sed "s/^['\"]//; s/['\"]$//")"
[ -n "$SECRET" ] || exit 1
curl -fsS -m 55 -H "Authorization: Bearer $SECRET" http://127.0.0.1:3000/api/cron >/dev/null
