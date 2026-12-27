export function arrows(w,h,marks) {
 const k=Math.min(1.13,Math.max(0.75,w/1366)), R=19*k
 const intersect=(a,b,pad=0)=>a[0]-pad<b[0]+b[2]&&a[0]+a[2]+pad>b[0]&&a[1]-pad<b[1]+b[3]&&a[1]+a[3]+pad>b[1]
 const inFrame=([x,y,a,b])=>x>=2&&y>=2&&x+a<=w-2&&y+b<=h-2
 const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n))
 const candidates=marks.map(([x,y,a,b],i)=>{
  let all=[]
  for(let [vx,vy] of [[-1,0],[1,0],[0,-1],[0,1]]){
   for(let f of (vx?b:a)>180?[.5,.28,.72,.15,.85]:[.5]){
    const anchor=[x+(vx===0?f:vx>0?1:0)*a,y+(vy===0?f:vy>0?1:0)*b]
    for(let d of [83,65,58,98])for(let bend of [0,.48,-.48,.93,-.93]){
     const cx=anchor[0]+d*k*(vx+bend*vy),cy=anchor[1]+d*k*(vy+bend*vx)
     const dx=cx-anchor[0],dy=cy-anchor[1],l=Math.sqrt(dx*dx+dy*dy),ux=dx/l,uy=dy/l
     const bb=[cx-R-3,cy-R-3,2*R+6,2*R+6]
     if(!inFrame(bb))continue
     const p=[anchor[0]+8*k*ux,anchor[1]+8*k*uy]
     const path=[bb]
     for(let q=12*k;q<l-R;q+=7*k)path.push([anchor[0]+ux*q-5*k,anchor[1]+uy*q-5*k,10*k,10*k])
     if(marks.some((m,j)=>j!==i&&path.some(t=>intersect(t,m,5))))continue
     let score=10*Math.abs(bend)+Math.abs(d-83)*.22+Math.abs(f-.5)*8+(vx?0:2.2)
     if(vx===1&&x<.62*w)score-=1.5
     if(vx===-1&&x>=.62*w)score-=1.5
     if(vy===1&&y>h*.55||vy===-1&&y<h*.45)score+=2
     if(!vx&&a>170)score-=2.2
     const edge=Math.min(cx,cy,w-cx,h-cy)-R
     if(edge<14)score+=6
     const points=[[...p],[p[0]+(ux*19-uy*10)*k,p[1]+(uy*19+ux*10)*k],[p[0]+(ux*19+uy*10)*k,p[1]+(uy*19-ux*10)*k]]
     const tip=[p[0]+ux*14*k,p[1]+uy*14*k]
     all.push({x:cx,y:cy,r:R,tip,points,path,score})
    }
   }
  }
  return {i,all:all.sort((a,b)=>a.score-b.score)}
 })
 const result=[]
 for(const {i,all} of candidates.sort((a,b)=>a.all.length-b.all.length)){
  const pick=all.find(p=>!result.some(r=>r.path.some(t=>p.path.some(s=>intersect(t,s,3)))))
  if(!pick)throw Error('No safe arrow '+(i+1)+' in '+JSON.stringify(marks))
  const [u,v,a,b]=marks[i]
  let X=clamp(u-3.5,3,w-3),Y=clamp(v-3.5,3,h-3)
  result.push({...pick,no:i+1,rect:[X,Y,clamp(u+a+3.5,4,w-3)-X,clamp(v+b+3.5,4,h-3)-Y],k})
 }
 return result.sort((a,b)=>a.no-b.no).map(({path,score,...o})=>JSON.parse(JSON.stringify(o,(k,v)=>typeof v==='number'?Math.round(v*10)/10:v)))
}
