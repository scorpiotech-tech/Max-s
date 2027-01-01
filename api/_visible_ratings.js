// نقطة واحدة تقرر أنهي تقييمات بتدخل في الأرقام. أي متوسط أو توزيع نجوم أو لوحة صحة أو نجوم أصناف
// لازم يعدّي من هنا، عشان رقم الإدارة والرقم اللي العميل شايفه في المنيو مايختلفوش.
// التقييم المخفي: orders.rating_hidden أو item_ratings.hidden. المخفي بيتعدّ لوحده (الإدارة تعرف إن في مستبعد).
const isHidden=r=>!!(r&&(r.rating_hidden||r.hidden));
function split(rows){const visible=[],hidden=[];for(const r of rows||[])(isHidden(r)?hidden:visible).push(r);return {visible,hidden};}
const visibleRatings=rows=>split(rows).visible;
const hiddenCount=rows=>split(rows).hidden.length;
// بيجرّب الاستعلام بعمود الإخفاء، ولو العمود لسه مش موجود (ملف SQL ماتشغّلش) بيرجع للاستعلام القديم.
// fetchFn(selectColumnsExtra) -> rows. بيرجع {rows, hideReady}.
async function loadWithHidden(fetchFn){
  try{ return {rows:await fetchFn(true),hideReady:true}; }
  catch(e){ return {rows:await fetchFn(false),hideReady:false}; }
}
module.exports={isHidden,split,visibleRatings,hiddenCount,loadWithHidden};
