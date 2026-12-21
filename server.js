async function aiAsk(hist){const c=new AbortController(),t=setTimeout(()=>c.abort(),20000);
 try{const res=await fetch(AI_URL,{method:'POST',signal:c.signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+AI_KEY},
   body:JSON.stringify({model:AI_MODEL,instructions:AI_SYS,input:hist.slice(-12),max_output_tokens:300})});
  if(!res.ok)throw new Error('http '+res.status);const j=await res.json();
  const out=j.choices?.[0]?.message?.content||j.output_text||(j.output||[]).flatMap(o=>o.content||[]).map(x=>x.text||'').join('');const txt=String(out).trim();
  if(!txt)throw new Error('empty reply');return txt.slice(0,500)}
 finally{clearTimeout(t)}}
