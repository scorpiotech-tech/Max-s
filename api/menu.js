const {json,fail,getMenu,stopwatch}=require('./_lib');
const {slimImages}=require('./_img');
module.exports=async function(req,res){try{if(req.method!=='GET')return fail(res,405,'Method not allowed');const _T=stopwatch('api_menu');const m=await getMenu();_T.mark('db');const out=slimImages({categories:m.categories.filter(x=>x.active!==false),items:m.items.filter(x=>x.active!==false),noteStops:m.noteStops||[]});_T.finish(res);return json(res,200,out,'public, s-maxage=3, stale-while-revalidate=5')}catch(e){return fail(res,e.status||500,e.message||'Server error')}};
