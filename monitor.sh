#!/bin/bash
# مراقب Max's v2 - تنبيهات مفسّرة على تليجرام
exec 9>/var/lock/maxs-monitor.lock; flock -n 9 || exit 0
. /opt/maxs/telegram.env
SITE="${SITE:-https://www.mrmaxs.com}"
S=/var/lib/maxs-monitor; mkdir -p "$S"
TRUST=/opt/maxs/trusted_ips.txt; touch "$TRUST"
LOG=/var/log/maxs-monitor.log
REMIND=900
# ---- حدود (عدّلها براحتك) ----
FLOOD_SUSP=150      # طلبات/دقيقة من IP مشبوه
FLOOD_APP=1500      # طلبات/دقيقة من IP شكله تطبيق عادي قبل ما نقلق
ORD_NEW_MIN=10; ORD_PREP_MIN=90; ORD_OUT_MIN=120; ORD_QUIET_MIN=180
ORD_SPIKE=8         # أوردرات في 10 دقايق
ORD_CANCEL=3        # إلغاءات في 30 دقيقة
ORD_DUP=3           # أوردرات من عميل واحد في 30 دقيقة
EXCLUDE_CTR='^$'    # أسماء حاويات دوكر تتجاهلها (regex)

tg(){ curl -s -m 10 "https://api.telegram.org/bot${TG_TOKEN}/sendMessage" -d chat_id="$TG_CHAT_ID" --data-urlencode text="$1" >/dev/null || true; }
log(){ echo "$(date '+%F %T') $*" >> "$LOG"; }
# bad KEY ICON TITLE WHAT WHY TODO
bad(){ f="$S/$1"; now=$(date +%s)
  if [ ! -f "$f" ] || [ $((now-$(cat "$f"))) -ge $REMIND ]; then
    tg "$2 $3

📌 اللي حصل: $4

🧠 معناه: $5

✅ اعمل إيه: $6"
    echo $now > "$f"; log "ALERT $1 | $3 | $4"
  fi; }
ok(){ f="$S/$1"; if [ -f "$f" ]; then rm -f "$f"; tg "✅ رجع طبيعي: $2"; log "OK $1"; fi; }
label(){ awk -v ip="$1" '$1==ip{$1="";sub(/^ /,"");print;exit}' "$TRUST"; }
geo(){ f="$S/geo-${1//[:.]/_}"
  [ -s "$f" ] || curl -s -m 4 "http://ip-api.com/line/$1?fields=country,isp&lang=ar" 2>/dev/null | paste -sd'/' > "$f"
  if [ -s "$f" ]; then cat "$f"; else echo "غير معروف"; fi; }

digest(){
  Y=$(TZ=UTC date -d yesterday '+%d/%b/%Y')
  data=$(ls -t /var/log/nginx/access.log /var/log/nginx/access.log.1 /var/log/nginx/access.log.2.gz 2>/dev/null | xargs -r zcat -f 2>/dev/null | grep -F "[$Y:")
  tot=$(printf '%s\n' "$data" | grep -c .)
  e5=$(printf '%s\n' "$data" | awk -F'"' '{split($3,s," "); if(s[1]>=500)c++} END{print c+0}')
  a4=$(printf '%s\n' "$data" | awk -F'"' '{split($3,s," "); if(s[1]==401||s[1]==403)c++} END{print c+0}')
  uq=$(printf '%s\n' "$data" | awk 'NF&&$1!="127.0.0.1"&&$1!="::1"{print $1}' | sort -u | wc -l)
  topl=""
  while read -r n ip; do [ -z "$ip" ] && continue
    lb=$(label "$ip"); [ -z "$lb" ] && lb=$(geo "$ip")
    topl="$topl
• $ip — $n طلب ($lb)"
  done < <(printf '%s\n' "$data" | awk 'NF&&$1!="127.0.0.1"&&$1!="::1"{print $1}' | sort | uniq -c | sort -rn | head -5 | sed 's/^ *//')
  o=$(docker exec supabase-db psql -U postgres -d postgres -tA -F' ' -c "select count(*), count(*) filter (where order_status='delivered'), count(*) filter (where order_status='cancelled'), coalesce(sum(total) filter (where order_status='delivered'),0)::bigint from public.orders where business_date=(now() at time zone 'Africa/Cairo')::date-1;" 2>/dev/null)
  read -r oa od oc os <<< "${o:-0 0 0 0}"
  bf=$(ls -t /opt/backups/db-*.sql.gz 2>/dev/null | head -1); bt="مفيش!"; [ -n "$bf" ] && bt=$(date -r "$bf" '+%F %H:%M')
  j=$(journalctl _COMM=sshd --since "24 hours ago" --no-pager 2>/dev/null)
  sf=$(printf '%s\n' "$j" | grep -c "Failed password\|Invalid user"); sa=$(printf '%s\n' "$j" | grep -c Accepted)
  ce=$(echo | timeout 8 openssl s_client -connect 127.0.0.1:443 -servername www.mrmaxs.com 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
  certd="غير معروف"; [ -n "$ce" ] && certd=$(( ( $(date -d "$ce" +%s) - $(date +%s) ) / 86400 ))
  u=$(df / --output=pcent | tail -1 | tr -dc 0-9); mem=$(free | awk '/Mem:/{printf "%d",($2-$7)*100/$2}')
  v="🟢 كله هادي"; { [ "$e5" -gt 50 ] || [ "$a4" -gt 200 ]; } && v="🟠 فيه أخطاء/محاولات رفض أكتر من العادي، راجع الأرقام تحت"
  tg "📊 تقرير امبارح (بتوقيت السيرفر UTC)

$v

🌐 الموقع: $tot طلب من $uq زائر (IP)
• أخطاء السيرفر (5xx): $e5
• محاولات مرفوضة (401/403): $a4

🍗 الأوردرات: $oa أوردر | $od اتسلّم | $oc اتلغى | مبيعات المسلَّم: $os جنيه

🔝 أكتر IPs ضغطاً:$topl

💾 آخر باك أب: $bt
🔐 SSH: $sa دخول ناجح | $sf محاولة فاشلة (عادي، الباسورد معطّل)
🖥️ الديسك ${u}% | الرام ${mem}%
🔒 شهادة السيرفر باقي لها: $certd يوم"
  case "$certd" in ''|*[!0-9]*) ;; *) [ "$certd" -lt 14 ] && tg "🟠 شهادة الـ SSL على السيرفر هتنتهي بعد $certd يوم. جدّدها قبل ما الموقع يقع." ;; esac
}

case "$1" in
  trust) echo "$2 ${3:-موثوق}" >> "$TRUST"; echo "تمام: $2 اتضاف كموثوق (${3:-موثوق})"; exit 0;;
  test) tg "🧪 تجربة: المراقب شغال ✅ ($(hostname))"; exit 0;;
  digest) digest; exit 0;;
esac

find "$S" \( -name 'flood-*' -o -name 'auth-*' -o -name 'scan-*' -o -name 'ssh-*' \) -mmin +1440 -delete 2>/dev/null
find "$S" -name 'digest-*' -mmin +2880 -delete 2>/dev/null

# ================= الموقع =================
r=$(curl -sL -o /dev/null -m 10 -w '%{http_code} %{time_total}' "$SITE"); code=${r% *}; tt=${r#* }
if [ "$code" != "200" ]; then
  bad site 🔴 "الموقع مش شغال" "الموقع رجّع كود $code (000 يعني مفيش رد خالص)" "العملاء مش هيعرفوا يفتحوا الموقع ولا يطلبوا أونلاين." "شغّل: sudo systemctl status maxs nginx ، ولو شغالين شوف Cloudflare."
elif awk "BEGIN{exit !($tt>8)}"; then
  bad site 🟠 "الموقع بطيء جداً" "الموقع بيرد في ${tt} ثانية" "العملاء هيستنوا كتير وممكن يسيبوا الطلب." "شوف الحمل: uptime ، وراجع الداتابيز والرام."
else ok site "الموقع"; fi

# ================= الخدمات والموارد =================
for s in maxs nginx; do
  if systemctl is-active --quiet $s; then ok svc-$s "خدمة $s"
  else bad svc-$s 🔴 "خدمة $s واقفة" "الخدمة $s مش شغالة" "جزء من الموقع أو كله واقف." "شغّلها: sudo systemctl restart $s ، وبعدين شوف السبب: sudo journalctl -u $s -n 30"; fi
done
if docker ps --format '{{.Names}}' | grep -qx supabase-db; then ok db "الداتابيز"
else bad db 🔴 "الداتابيز واقفة" "حاوية supabase-db مش شغالة" "مفيش أوردرات ولا دخول ستاف هيشتغل." "شغّلها: cd /opt/supabase && sudo docker compose up -d"; fi
dead=$( { docker ps -a --filter status=exited --filter status=dead --format '{{.Names}}'; docker ps --filter health=unhealthy --format '{{.Names}}'; } 2>/dev/null | grep -Ev "$EXCLUDE_CTR" | sort -u | paste -sd' ')
if [ -n "$dead" ]; then bad ctr 🟠 "حاويات دوكر فيها مشكلة" "الحاويات دي واقفة أو بايظة: $dead" "جزء من Supabase (تسجيل دخول/رفع صور/API) ممكن يكون واقف." "جرّب: cd /opt/supabase && sudo docker compose up -d ، ولو حاوية واقفة بقصد ضيف اسمها في EXCLUDE_CTR."
else ok ctr "حاويات دوكر"; fi
u=$(df / --output=pcent | tail -1 | tr -dc 0-9)
if [ "${u:-0}" -ge 90 ]; then bad disk 🟠 "الديسك قرّب يمتلي" "الديسك ${u}% ممتلي" "لو اتملى الداتابيز والباك أب هيقفوا." "امسح باك أب قديم من /opt/backups أو لوجات: sudo du -sh /opt/* /var/log/* | sort -h | tail"; else ok disk "الديسك"; fi
mem=$(free | awk '/Mem:/{printf "%d",($2-$7)*100/$2}')
if [ "${mem:-0}" -ge 92 ]; then bad mem 🟠 "الرام قربت تخلص" "استهلاك الرام ${mem}%" "السيرفر ممكن يبطّأ أو يقفل خدمة." "شوف مين بياكل: ps aux --sort=-%mem | head -5"; else ok mem "الرام"; fi
l=$(cut -d' ' -f1 /proc/loadavg); c=$(nproc)
if awk "BEGIN{exit !($l>$c*2)}"; then bad load 🟠 "السيرفر تقيل" "الحمل $l على $c معالج" "الموقع هيبقى بطيء." "شوف: top -o %CPU ، وممكن يكون ضغط أو هجوم."; else ok load "حمل السيرفر"; fi

# ================= SSH =================
j=$(journalctl _COMM=sshd --since "1 min ago" --no-pager 2>/dev/null)
n=$(echo "$j" | grep -c "Failed password\|Invalid user")
if [ "$n" -ge 50 ]; then bad ssh-brute 🟠 "تخمين على SSH" "$n محاولة دخول فاشلة في دقيقة" "حد بيجرّب يخمّن الدخول. مش خطر لأن الباسورد معطّل والدخول بالمفتاح بس." "مفيش حاجة تعملها. لو مستمر لساعات فكّر في fail2ban."; fi
echo "$j" | grep "Accepted" | while read -r ln; do
  h=$(echo "$ln" | md5sum | cut -c1-12); [ -f "$S/ssh-$h" ] && continue; touch "$S/ssh-$h"
  ip=$(echo "$ln" | sed -n 's/.* from \([^ ]*\) port.*/\1/p'); usr=$(echo "$ln" | sed -n 's/.*for \([^ ]*\) from.*/\1/p')
  lb=$(label "$ip")
  if [ -n "$lb" ]; then tg "🔑 دخول SSH: المستخدم $usr من $lb ($ip) — معروف ✅"
  else tg "🔑 دخول SSH جديد

📌 اللي حصل: المستخدم $usr دخل السيرفر من $ip ($(geo "$ip"))

🧠 معناه: لو ده إنت فطبيعي. لو مش إنت فده اختراق.

✅ اعمل إيه: لو إنت: sudo /opt/maxs/monitor.sh trust $ip \"جهازي\" عشان يبقى معروف. لو مش إنت: غيّر مفاتيح SSH وراجع sudo last -a فوراً."
  fi
done

# ================= ترافيك الموقع =================
L=/var/log/nginx/access.log
d=$(TZ=UTC date -d '1 min ago' '+%d/%b/%Y:%H:%M')
m=""; [ -r $L ] && m=$(tail -n 40000 $L | grep -F "[$d")
if [ -n "$m" ]; then
  echo "$m" | awk 'BEGIN{FS="\""}
  { split($1,a," "); ip=a[1]; split($2,r," "); path=r[2]; sub(/\?.*/,"",path)
    split($3,s," "); st=s[1]+0; t[ip]++
    if(st>=200&&st<400) g[ip]++; else if(st>=400&&st<500) c4[ip]++; else if(st>=500) c5[ip]++
    if((st==401||st==403)&&r[1]!="GET") a4[ip]++
    if($4 ~ /mrmaxs\.com/) rf[ip]++
    k=ip SUBSEP path; p[k]++; if(p[k]>mx[ip]){mx[ip]=p[k]; top[ip]=path}
    if(!(ip in ua)) ua[ip]=$6 }
  END{ for(i in t) printf "%s\t%d\t%d\t%d\t%d\t%d\t%d\t%s\t%s\n", i,t[i],g[i],c4[i],c5[i],a4[i],rf[i],(top[i]==""?"-":top[i]),(ua[i]==""?"-":substr(ua[i],1,70)) }' |
  while IFS=$'\t' read -r ip tot good c4 c5 a4 rf top ua; do
    [ "$ip" = "127.0.0.1" ] || [ "$ip" = "::1" ] && continue
    key=${ip//[:.]/_}; lb=$(label "$ip")
    err=$((c4+c5)); pct=$((err*100/tot)); refp=$((rf*100/tot))
    appish=0; [ $refp -ge 70 ] && [ $pct -le 10 ] && appish=1
    robot=0; echo "$ua" | grep -qiE 'curl|python|wget|scrapy|go-http|java/|bot|crawl|spider|httpclient|^-$' && robot=1
    if [ -n "$lb" ]; then
      [ "$tot" -ge 3000 ] && bad "flood-$key" 🟠 "ضغط عالي جداً من $lb" "$ip ($lb) عمل $tot طلب في دقيقة" "الـ IP معروف عندك بس الرقم أكبر بكتير من المعتاد." "غالباً صفحة ستاف معلقة في لوب. خلّي الفرع يقفل الصفحات ويفتح واحدة بس."
    elif [ "$tot" -ge $FLOOD_SUSP ] && { [ $appish -eq 0 ] || [ $robot -eq 1 ]; }; then
      why=""; [ $robot -eq 1 ] && why="$why• الجهاز شكله برنامج/روبوت مش متصفح. "
      [ $refp -lt 30 ] && why="$why• أغلب الطلبات مش جاية من صفحات موقعك. "
      [ $pct -ge 30 ] && why="$why• ${pct}% من الطلبات أخطاء (شكل سكانر أو تخمين). "
      [ -z "$why" ] && why="• عدد الطلبات عالي ومصدرها مش واضح. "
      bad "flood-$key" 🚨 "ضغط مشبوه" "$ip ($(geo "$ip")) عمل $tot طلب في دقيقة. أكتر صفحة: $top. الجهاز: $ua" "$why" "لو ده فرع/جهاز بتاعك: sudo /opt/maxs/monitor.sh trust $ip \"اسم الفرع\" . لو مش معروف: Cloudflare ← Security ← WAF ← Tools ← IP Access Rules ← Block للـ IP ده."
    elif [ "$tot" -ge $FLOOD_APP ]; then
      bad "flood-$key" 🟠 "ضغط كبير جداً (شكله تطبيق عادي)" "$ip ($(geo "$ip")) عمل $tot طلب في دقيقة على $top بنسبة نجاح عالية" "الطلبات شبه الطلبات العادية بس العدد غير طبيعي. غالباً شاشات ستاف كتير أو صفحة معلقة في لوب." "اسأل الفرع عن عدد الأجهزة المفتوحة. لو فرع معروف: sudo /opt/maxs/monitor.sh trust $ip \"اسم الفرع\""
    fi
    if [ "${a4:-0}" -ge 20 ]; then
      bad "auth-$key" 🚨 "تخمين على صفحات الدخول" "$ip ${lb:+($lb)} جرّب $a4 طلب مرفوض (401/403) في دقيقة" "حد بيخمّن باسوردات أو بيجرّب يدخل صفحات ممنوعة." "لو مش جهاز معروف، احظره من Cloudflare ← IP Access Rules. ولو موظف نسي الباسورد فعادي."
    fi
  done
  echo "$m" | grep -E '\.env|\.git/|wp-login|wp-admin|phpmyadmin|etc/passwd|\.\./|\.sql' | awk '$1!="127.0.0.1" && $1!="::1"{c[$1]++} END{for(i in c) if(c[i]>=3) print i, c[i]}' | while read -r ip n; do
    bad "scan-${ip//[:.]/_}" 🚨 "حد بيدوّر على ملفات حساسة" "$ip ($(geo "$ip")) طلب $n ملف حساس (.env/.git/wp-login...)" "ده سكانر آلي بيدوّر على ثغرات. مش بيدخل بس بيجرّب." "Cloudflare Bot Fight Mode بيصدّ معظمهم. لو بيتكرر احظر الـ IP من IP Access Rules، وتأكد إن مفيش ملف .env متاح من برا."
  done
  e5=$(echo "$m" | awk -F'"' '{split($3,s," "); if(s[1]>=500)c++} END{print c+0}')
  if [ "$e5" -ge 10 ]; then
    t5=$(echo "$m" | awk -F'"' '{split($3,s," "); if(s[1]>=500){split($2,r," "); print r[2]}}' | sed 's/?.*//' | sort | uniq -c | sort -rn | head -1 | sed 's/^ *//')
    bad err5 🔴 "الموقع بيرجّع أخطاء داخلية" "$e5 خطأ 5xx في دقيقة. أكتر صفحة بتفشل: $t5" "فيه عطل في الكود أو الداتابيز، العملاء بيشوفوا خطأ." "شوف: sudo journalctl -u maxs -n 50 ، وراجع آخر تعديل عملته."
  else ok err5 "أخطاء الموقع"; fi
fi

# ================= الأوردرات =================
if r=$(docker exec supabase-db psql -U postgres -d postgres -tA -F' ' -c "
select
 count(*) filter (where order_status='new' and not is_scheduled and created_at < now()-interval '${ORD_NEW_MIN} minutes'),
 count(*) filter (where order_status='preparing' and coalesce(preparing_started_at,created_at) < now()-interval '${ORD_PREP_MIN} minutes'),
 count(*) filter (where order_status='out_for_delivery' and coalesce(out_for_delivery_at,created_at) < now()-interval '${ORD_OUT_MIN} minutes'),
 count(*) filter (where created_at > now()-interval '10 minutes'),
 count(*) filter (where order_status='cancelled' and coalesce(cancelled_at,created_at) > now()-interval '30 minutes'),
 coalesce((select max(c) from (select count(*) c from public.orders where created_at > now()-interval '30 minutes' and customer_id is not null group by customer_id) x),0),
 coalesce((extract(epoch from now()-max(created_at))/60)::int,99999)
from public.orders;" 2>/dev/null) && [ -n "$r" ]; then
  ok ordq "قراءة الأوردرات"
  read -r o_new o_prep o_out o_10 o_can o_dup o_mins <<< "$r"
  if [ "${o_new:-0}" -gt 0 ]; then bad o-new 🟠 "أوردر محدش استلمه" "$o_new أوردر جديد بقاله أكتر من $ORD_NEW_MIN دقايق من غير استلام" "الفرع ماشافش الأوردر أو شاشة الستاف/الإشعارات واقفة. العميل مستني." "كلّم الفرع فوراً وتأكد إن شاشة الستاف مفتوحة والصوت شغال."; else ok o-new "الأوردرات الجديدة"; fi
  if [ "${o_prep:-0}" -gt 0 ]; then bad o-prep 🟠 "أوردر عالق في التحضير" "$o_prep أوردر في التحضير بقاله أكتر من $ORD_PREP_MIN دقيقة" "الأوردر اتنسى أو الفرع مقفلوش في السيستم." "اسأل الفرع واقفل الأوردر من لوحة الستاف."; else ok o-prep "أوردرات التحضير"; fi
  if [ "${o_out:-0}" -gt 0 ]; then bad o-out 🟠 "أوردر عالق في التوصيل" "$o_out أوردر في التوصيل بقاله أكتر من $ORD_OUT_MIN دقيقة" "الأوردر اتأخر أو الدليفري نسي يقفله." "اتصل بالفرع/الدليفري."; else ok o-out "أوردرات التوصيل"; fi
  if [ "${o_10:-0}" -ge $ORD_SPIKE ]; then bad o-spike 🟠 "ضغط أوردرات غير عادي" "$o_10 أوردر في آخر 10 دقايق" "ممكن عرض شغال (طبيعي) أو حد بيبعت أوردرات وهمية." "لو مفيش عرض، افتح الأوردرات الجديدة وشوف الأرقام والعناوين."; else ok o-spike "ضغط الأوردرات"; fi
  if [ "${o_dup:-0}" -ge $ORD_DUP ]; then bad o-dup 🟠 "عميل واحد بعت أوردرات كتير" "نفس العميل عمل $o_dup أوردرات في نص ساعة" "ممكن ضغط مكرر بالغلط أو أوردرات وهمية." "راجع الأوردرات دي قبل ما الفرع يحضّرها."; else ok o-dup "تكرار الأوردرات"; fi
  if [ "${o_can:-0}" -ge $ORD_CANCEL ]; then bad o-can 🟠 "إلغاءات كتير" "$o_can أوردر اتلغى في آخر نص ساعة" "ممكن مشكلة في الدفع أو نقص أصناف أو أوردرات وهمية." "شوف أسباب الإلغاء (cancel_reason) في لوحة الإدارة."; else ok o-can "الإلغاءات"; fi
  h=$((10#$(TZ=Africa/Cairo date +%H)))
  if [ $h -ge 13 ] && [ $h -le 23 ] && [ "${o_mins:-0}" -ge $ORD_QUIET_MIN ]; then
    bad o-quiet 🟠 "مفيش أوردرات من فترة" "مفيش أوردر جديد بقاله $o_mins دقيقة وإحنا في وقت الشغل" "ممكن هدوء عادي، أو الموقع/الطلب أونلاين فيه مشكلة ومحدش عارف." "جرّب تعمل أوردر تجربة من موبايلك وتتأكد إنه بيوصل."
  else ok o-quiet "تدفق الأوردرات"; fi
else
  bad ordq 🔴 "مش قادر أقرا الأوردرات" "الاستعلام على جدول orders فشل" "الداتابيز مش بترد أو فيه مشكلة في الجدول." "شوف: sudo docker logs supabase-db --tail 30"
fi

# ================= الباك أب =================
. /opt/maxs/events.sh
if [ -z "$(find /opt/backups -name 'db-*.sql.gz' -mmin -1560 2>/dev/null)" ]; then
  bad backup 🔴 "مفيش باك أب جديد" "آخر باك أب أقدم من 26 ساعة" "الباك أب الليلي ما اشتغلش أو فشل، ولو حصل عطل مفيش نسخة حديثة." "شغّله يدوي: sudo /opt/backups/backup.sh ، وراجع رسايل ❌ على تليجرام."
else ok backup "الباك أب"; fi

# ================= التقرير اليومي 9 الصبح بتوقيت القاهرة =================
if [ "$(TZ=Africa/Cairo date +%H%M)" = "0900" ] && [ ! -f "$S/digest-$(date +%F)" ]; then
  touch "$S/digest-$(date +%F)"; digest
fi
