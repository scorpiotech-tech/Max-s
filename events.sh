# أحداث التشغيل: أوردر جديد / شيفت / يوم عمل / مشغول، تنبيه مرة واحدة لكل حدث
SEP=$'\x1f'
evq(){ docker exec supabase-db psql -U postgres -d postgres -tA -F "$SEP" -c "$1" 2>/dev/null; }
evwm(){ local f="$S/evwm-$1" n0
  if [ ! -s "$f" ]; then n0=$(evq "select now()::text"); [ -n "$n0" ] && echo "$n0" > "$f"; return 1; fi
  cat "$f"; }
evdur(){ local m=$1; [ "$m" -lt 0 ] 2>/dev/null && m=0; echo "$((m/60)) ساعة و$((m%60)) دقيقة"; }

# ---- أوردر جديد ----
if wm=$(evwm orders); then
  rows=$(evq "select o.created_at::text, coalesce(o.order_number::text,''), coalesce(b.name,''), coalesce(o.order_type,''), round(coalesce(o.total,0))::bigint, coalesce(c.name,''), coalesce(c.phone,''), replace(replace(coalesce(nullif(o.address,''),c.saved_address,''),chr(10),' '),chr(13),' '), o.is_scheduled::int, coalesce(to_char(o.scheduled_for at time zone 'Africa/Cairo','DD/MM HH24:MI'),''), to_char(o.created_at at time zone 'Africa/Cairo','HH24:MI') from public.orders o left join public.branches b on b.id=o.branch_id left join public.customers c on c.id=o.customer_id where o.created_at > '$wm'::timestamptz order by o.created_at limit 20")
  if [ -n "$rows" ]; then
    last=""
    while IFS="$SEP" read -r ts num br ty tot cn cp ad sch schf tm; do
      [ -z "$ts" ] && continue
      last=$ts
      case "$ty" in delivery) tyl="توصيل";; reservation) tyl="حجز";; *) tyl="$ty";; esac
      msg="🛒 أوردر جديد ${num:-(لسه من غير رقم)} - $tm
🏪 الفرع: $br${tyl:+ | $tyl}
💰 الإجمالي: $tot جنيه
👤 $cn - 📞 $cp
📍 ${ad:-مفيش عنوان}"
      [ "$sch" = "1" ] && msg="$msg
⏰ مجدول لـ: $schf"
      tg "$msg"; log "EVENT order $num"
    done <<< "$rows"
    [ -n "$last" ] && echo "$last" > "$S/evwm-orders"
  fi
fi

# ---- بدء شيفت ----
if wm=$(evwm shift_start); then
  rows=$(evq "select s.started_at::text, coalesce(st.name,''), coalesce(b.name,''), to_char(s.started_at at time zone 'Africa/Cairo','HH24:MI') from public.shifts s left join public.staff st on st.id=s.staff_id left join public.branches b on b.id=s.branch_id where s.started_at > '$wm'::timestamptz order by s.started_at limit 20")
  if [ -n "$rows" ]; then
    last=""
    while IFS="$SEP" read -r ts nm br tm; do
      [ -z "$ts" ] && continue; last=$ts
      tg "🟢 بدأ شيفت: $nm - $br ($tm)"; log "EVENT shift_start $nm"
    done <<< "$rows"
    [ -n "$last" ] && echo "$last" > "$S/evwm-shift_start"
  fi
fi

# ---- إنهاء شيفت ----
if wm=$(evwm shift_end); then
  rows=$(evq "select s.ended_at::text, coalesce(st.name,''), coalesce(b.name,''), round(extract(epoch from (s.ended_at-s.started_at))/60 - s.break_seconds/60.0)::int, s.auto_closed::int, to_char(s.ended_at at time zone 'Africa/Cairo','HH24:MI') from public.shifts s left join public.staff st on st.id=s.staff_id left join public.branches b on b.id=s.branch_id where s.ended_at is not null and s.ended_at > '$wm'::timestamptz order by s.ended_at limit 20")
  if [ -n "$rows" ]; then
    last=""
    while IFS="$SEP" read -r ts nm br mins auto tm; do
      [ -z "$ts" ] && continue; last=$ts
      x=""; [ "$auto" = "1" ] && x=" (اتقفل تلقائي)"
      tg "🔴 انتهى شيفت: $nm - $br ($tm) - المدة الفعلية $(evdur "$mins")$x"; log "EVENT shift_end $nm"
    done <<< "$rows"
    [ -n "$last" ] && echo "$last" > "$S/evwm-shift_end"
  fi
fi

# ---- بدء يوم العمل ----
if wm=$(evwm day_start); then
  rows=$(evq "select d.started_at::text, coalesce(d.started_by,''), to_char(d.started_at at time zone 'Africa/Cairo','HH24:MI') from public.business_days d where d.started_at > '$wm'::timestamptz order by d.started_at limit 5")
  if [ -n "$rows" ]; then
    last=""
    while IFS="$SEP" read -r ts by tm; do
      [ -z "$ts" ] && continue; last=$ts
      tg "📅 بدأ يوم العمل ($tm) بواسطة: ${by:-غير معروف}"; log "EVENT day_start $by"
    done <<< "$rows"
    [ -n "$last" ] && echo "$last" > "$S/evwm-day_start"
  fi
fi

# ---- إنهاء يوم العمل ----
if wm=$(evwm day_end); then
  rows=$(evq "select d.ended_at::text, coalesce(d.ended_by,''), to_char(d.ended_at at time zone 'Africa/Cairo','HH24:MI') from public.business_days d where d.ended_at is not null and d.ended_at > '$wm'::timestamptz order by d.ended_at limit 5")
  if [ -n "$rows" ]; then
    last=""
    while IFS="$SEP" read -r ts by tm; do
      [ -z "$ts" ] && continue; last=$ts
      tg "🌙 انتهى يوم العمل ($tm) بواسطة: ${by:-غير معروف}"; log "EVENT day_end $by"
    done <<< "$rows"
    [ -n "$last" ] && echo "$last" > "$S/evwm-day_end"
  fi
fi

# ---- مشغول الآن / متاح (لكل فرع) ----
rows=$(evq "select id, name, busy::int from public.branches where active order by name")
if [ -n "$rows" ]; then
  while IFS="$SEP" read -r bid bnm bbusy; do
    [ -z "$bid" ] && continue
    bf="$S/busy-$bid"
    if [ ! -f "$bf" ]; then echo "$bbusy" > "$bf"; continue; fi
    if [ "$(cat "$bf")" != "$bbusy" ]; then
      echo "$bbusy" > "$bf"
      if [ "$bbusy" = "1" ]; then tg "🟠 $bnm بقى «مشغول الآن» ($(TZ=Africa/Cairo date +%H:%M))"
      else tg "🟢 $bnm رجع «متاح الآن» ($(TZ=Africa/Cairo date +%H:%M))"; fi
      log "EVENT busy $bnm -> $bbusy"
    fi
  done <<< "$rows"
fi

# ---- أوردر مادخلش (من لوج الموقع: ORDER_REJECT) ----
rj_c="$S/rej.cursor"
find "$S" -name 'rej-*' -mmin +30 -delete 2>/dev/null
if [ ! -s "$rj_c" ]; then
  journalctl -u maxs -n 1 --show-cursor -o cat --no-pager 2>/dev/null | sed -n 's/^-- cursor: //p' > "$rj_c"
else
  rj_out=$(journalctl -u maxs --after-cursor="$(cat "$rj_c")" --show-cursor -o cat --no-pager 2>/dev/null)
  rj_nc=$(printf '%s\n' "$rj_out" | sed -n 's/^-- cursor: //p' | tail -1)
  [ -n "$rj_nc" ] && echo "$rj_nc" > "$rj_c"
  rj_sent=0; rj_more=0
  while IFS='|' read -r rj_tag rj_st rj_ph rj_nm rj_bid rj_msg; do
    [ "$rj_tag" = "ORDER_REJECT" ] || continue
    rj_f="$S/rej-$(printf '%s' "$rj_st$rj_ph$rj_msg" | md5sum | cut -c1-12)"
    [ -f "$rj_f" ] && continue
    touch "$rj_f"
    if [ $rj_sent -ge 5 ]; then rj_more=$((rj_more+1)); continue; fi
    rj_sent=$((rj_sent+1))
    rj_bn="$rj_bid"
    case "$rj_bid" in local-*) rj_bn=$(evq "select name from public.branches where id='${rj_bid//[^A-Za-z0-9_-]/}'");; esac
    rj_hint=""; [ "$rj_st" = "403" ] && rj_hint="
💡 لو العميل حقيقي: اطلب منه يحدّث الصفحة ويجرّب تاني."
    tg "⚠️ أوردر مادخلش (كود $rj_st)
👤 ${rj_nm:-غير معروف} - 📞 ${rj_ph:-مفيش رقم}
🏪 ${rj_bn:-غير معروف}
❗ السبب: ${rj_msg:-غير معروف}$rj_hint"
    log "EVENT reject $rj_st $rj_ph"
  done <<< "$rj_out"
  [ $rj_more -gt 0 ] && tg "⚠️ و$rj_more محاولة تانية اترفضت في نفس الدقيقة (راجع: sudo journalctl -u maxs | grep ORDER_REJECT)"
fi
