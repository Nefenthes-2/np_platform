// Original 4K tactical court, drawn at the final pixel resolution. Run with
// node tools/illustrate-court.mjs <new-output-directory>. The game needs only
// the finished JPEG. Positions below are shared with the map's wall mask.
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cellCenter, gridSize } from '../packages/engine/grid.js'

const root = process.argv[2]
if (!root) throw Error('Укажите новую папку для иллюстрации.')
const map = { grid: 'hex' }
const { width, height } = gridSize(map, 15, 10)
const px = 4096 / width
const cells = Array.from({ length: 10 }, (_, y) => Array.from({ length: 15 }, (_, x) => cellCenter(map, { x, y }, px)))
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH || undefined })
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 740 } })
  const data = await page.evaluate(paintCourt, { cells, width: 4096, height: Math.round(height * px) })
  await mkdir(root, { recursive: true })
  const bytes = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64')
  if (bytes.length > 8388608) throw Error('Карта не поместится в проект.')
  await writeFile(join(root, 'tidegate-court.jpg'), bytes, { flag: 'wx' })
  await page.locator('canvas').screenshot({ path: join(root, 'proof.png') })
  console.log(4096, Math.round(height * px), bytes.length)
} finally { await browser.close() }

function paintCourt({ cells, width: W, height: H }) {
  const board = document.createElement('canvas')
  board.width = W
  board.height = H
  board.style.width = '1180px'
  document.body.append(board)
  const c = board.getContext('2d', { alpha: false, willReadFrequently: true })
  const pi = Math.PI, full = pi * 2, X = W / 2, Y = H / 2
  let seq = 257821
  function r(n = 1) {
    seq = Math.imul(seq, 1664525) + 1013904223 >>> 0
    return n * seq / 4294967296
  }
  const int = n => Math.floor(r(n))
  const pick = a => a[int(a.length)]
  const jitter = d => r(d * 2) - d
  const p = (a, rad) => [Math.cos(a) * rad, Math.sin(a) * rad]
  const at = (x, y, a, draw) => {
    c.save()
    c.translate(x, y)
    c.rotate(a)
    draw()
    c.restore()
  }
  const filled = style => { c.fillStyle = style; c.fill() }
  const edge = (style, w) => { c.lineWidth = w; c.strokeStyle = style; c.stroke() }
  const rect = (x, y, w, h, style) => { c.fillStyle = style; c.fillRect(x, y, w, h) }
  const path = points => {
    c.beginPath()
    for (const [x, y] of points) c.lineTo(x, y)
  }
  const poly = (points, style, stroke, weight = 1) => {
    path(points)
    c.closePath()
    if (style) filled(style)
    if (stroke) edge(stroke, weight)
  }
  const line = (points, style, weight) => { path(points); edge(style, weight) }
  function disk(x, y, rad, style, stroke, w = 1) {
    c.beginPath()
    c.arc(x, y, rad, 0, full)
    if (style) filled(style)
    if (stroke) edge(stroke, w)
  }
  const gradient = (g, cols) => {
    cols.forEach((v, i) => g.addColorStop(i / (cols.length - 1), v))
    return g
  }
  const linear = (x, y, w, h, ...cols) => gradient(c.createLinearGradient(x, y, x + w, y + h), cols)
  function glow(x, y, rad, ...cols) {
    rect(x - rad, y - rad, rad * 2, rad * 2, gradient(c.createRadialGradient(x, y, 0, x, y, rad), cols))
  }
  function shadow(x, y, blur, draw) {
    c.save()
    c.shadowBlur = blur
    c.shadowColor = '#100f13d9'
    c.shadowOffsetX = x
    c.shadowOffsetY = y
    draw()
    c.restore()
  }
  const slab = ['#958878','#928679','#9b9080','#978b79','#93897e','#988f84','#8d877f','#968a83','#a69a87','#a5937d']
  const stone = ['#b2a18c','#b2a188','#958b7e','#a89b80','#a59987','#b9ac99','#8f8676','#a99884']
  function chip(x, y, w, h, fill, cut = 12, bevel = 5) {
    const pts = [[x + r(cut),y],[x + w - r(cut),y+jitter(2)],[x+w,y+r(cut)],[x+w-jitter(2),y+h-r(cut)],
      [x+w-r(cut),y+h],[x+r(cut),y+h+jitter(2)],[x,y+h-r(cut)],[x+jitter(2),y+r(cut)]]
    poly(pts, fill, '#332820b9', bevel * .72)
    c.save()
    c.clip()
    line([pts[6],pts[7],pts[0],pts[1]], '#ffe8b898', bevel * 1.7)
    line(pts.slice(1,7), '#1b181454', bevel * 1.8)
    for (let j = 0; j < 5; j++) {
      const fx = x + r(w), fy = y + r(h), b = r(h*.6)
      poly([[fx-b,fy],[fx+r(b),fy+r(b)],[fx+r(b),fy-r(b)]], j%2 ? '#f5e1c314' : '#100e1011')
    }
    if (r() < .19) {
      let u = x + r(w), v = y
      const trace = [[u,v]]
      for (let i = 0; i < 9; i++) trace.push([u += jitter(16), v += r(h*.22)])
      line(trace,'#34281f98',2.2)
      c.translate(2, 1)
      line(trace,'#efd8ae71',1.2)
    }
    c.restore()
  }
  function blocks(x, y, w, h, size, colors, b = 4) {
    let v = y
    while (v < y+h) {
      const row = Math.min(size * (.85 + r(.32)), y+h-v)
      let u = x
      while (u < x+w) {
        let span = Math.min(size*(1.04+r(.85)), x+w-u)
        if (x + w - u - span < size * .5) span = x + w - u
        chip(u+2, v+2, span-4, row-4, pick(colors), size*.22, b)
        u += span
      }
      v += row
    }
  }
  rect(0,0,W,H,'#3a3529')
  c.lineJoin = c.lineCap = 'round'
  blocks(0,0,W,H,78,slab)
  for (let i = 0; i < 225; i++) glow(r(W),r(H),50+r(360), pick(['#46312154','#8c784a33','#493b3233','#c8ae8a50','#17263140']), '#39302300')
  // Surround the stonework with a low, weather-stained lip and weeds.
  function moss(x, y, radius) {
    glow(x,y,radius, '#1b250b99','#4b4d1b55','#40501c00')
    for (let i = 0; i < radius * 2; i++) {
      const [a,b] = p(r(full),r(radius))
      const q = pick(['#565726','#37381e','#7c7831','#77753a','#5a6327','#a3993b'])
      const s = 2+r(8)
      poly([[x+a,y+b],[x+a+s*.67,y+b-s*1.6],[x+a-s,y+b-s*.72]],q+'b4')
    }
  }
  for (let i = 0; i < 290; i++) {
    const x = r(W), y = r(H)
    if (Math.min(x, W-x, y, H-y) < 510 || r()<.09) moss(x,y,20+r(125))
  }
  // Individually cut stones in an annular band.
  function ring(radius, w, n, colors, gap = .008) {
    for (let i = 0; i < n; i++) {
      const a = i * full / n, b = (i+1) * full / n
      const points = [p(a+gap,radius-w),p(a+gap,radius),p(b-gap,radius),p(b-gap,radius-w)]
      poly(points, pick(colors), '#32291f', 3)
      line(points.slice(0,3),'#eedeb775',3)
    }
  }
  // Worn bronze and river-green inlay in a rose of the winds.
  at(X,Y,0,() => {
    disk(0,0,584,'#373633','#4d3f32',14)
    ring(587,54,60,stone,.0035)
    ring(524,22,44,['#bd904d','#c69b57','#947039'],.005)
    ring(492,90,40,['#325b59','#3c5a51','#3d716c','#3d7166','#476b64','#336061'],.006)
    ring(394,27,42,stone,.005)
    disk(0,0,359,'#62594e','#1f241d',7)
    for(let i=0;i<32;i++) {
      const a=i*pi/16
      poly([[0,0],p(a,348),p(a+pi/16,348)],pick(slab),'#554632',4)
    }
    for(let i=0;i<40;i++) at(0,0,(i+.5)*full/40,() => {
      poly([[451,-16],[473,0],[451,16],[426,0]],i%5 ? '#b29354' : '#dbb66a','#281e15',3)
    })
    for(let i=0;i<16;i++) at(0,0,i*pi/8,() => {
      const d = i%2 ? 214 : i%4 ? 318 : 408
      poly([[66,-52],[d,0],[66,52],[118,0]],'#473b29','#422e18',12)
      poly([[66,-52],[d,0],[118,0]],'#e3c587')
      poly([[118,0],[d,0],[66,52]],'#91662f')
    })
    disk(0,0,130,'#59422b','#cab177',9)
    ring(124,33,20,stone)
    disk(0,0,84,'#30574c','#251c16',8)
    crest(0,0,1.1)
    for(let i=0;i<80;i++) {
      const [x,y]=p(r(full),r(563))
      glow(x,y,15+r(90),'#241f2157','#4b483500')
    }
  })

  function crest(x,y,k) {
    at(x,y,0,() => {
      c.scale(k,k)
      const thread = '#e8b969'
      const stem = [[0,-65],[8,-35],[3,-12],[4,47],[-4,53],[-4,-12],[-8,-35]]
      poly(stem,thread,'#663d20',2)
      for (let i=0;i<3;i++) for(const side of [-1,1]) {
        const a = i*22
        poly([[0,a-10],[side*35,a-45],[side*28,a-20],[side*16,a-19],[0,a-2]],thread,'#6a4020',2)
      }
      poly([[-10,49],[0,37],[10,49],[0,64]],thread)
    })
  }
  function wall(w) {
    rect(0,-95,w,246,'#443a2b')
    blocks(0,40,w,112,60, ['#615444','#544638','#625548','#423939'],7)
    rect(0,45,w,110,linear(0,45,0,110,'#090e11e6','#0c090927','#07080a32'))
    rect(0,-80,w,154,'#302720')
    blocks(0,-74,w,144,72,stone,9)
    for(let i=12;i<w-118;i+=221) {
      shadow(16,26,17,()=>rect(i-5,-76,126,133,'#48382e'))
      chip(i,-85,118,124,pick(stone),18,10)
      chip(i+10,-75,98,104,pick(stone),15,4)
    }
  }
  // Shade from the parapet. The gates remain open along the east-west route.
  for(const [x,y,a,w] of [[0,115,0,W],[W,H-115,pi,W],[135,H,-pi/2,H],[W-135,0,pi/2,H]]) at(x,y,a,() => {
    const wide = w===W
    const n = wide ? w : w/2-330
    for(const i of (wide ? [0] : [0,w-n])) at(i,0,0,()=>{
      rect(0,140,n,240,linear(0,140,0,240,'#0e1114c5','#0f101430','#12171300'))
      shadow(7,22,32,()=>rect(0,-80,n,225,'#1b130f'))
      wall(n)
      for(let j=40;j<n;j+=90+r(140)) if(r()<.7) moss(j,143+jitter(16),28+r(62))
    })
  })
  // Buttresses, old turret foundations and the great gate.
  for(const [x,y] of [[280,210],[W-280,210],[280,H-210],[W-280,H-210]]) at(x,y,pi/8,()=>{
    shadow(28,54,46,()=>disk(0,0,247,'#2b251e'))
    disk(0,10,245,'#544436','#302820',14)
    ring(241,58,18,stone)
    disk(0,0,179,'#362f29','#615744',8)
    ring(163,98,14,slab)
    disk(0,0,62,'#695f55','#1f1b1b',7)
    for(let k=0;k<8;k++) at(0,0,k*pi/4,()=>{
      shadow(2,18,12,()=>chip(-54,-257,112,96,pick(stone),15,9))
    })
  })
  at(W-35,Y,0,()=>{
    rect(-336,-306,402,612,'#4e4236')
    for(let i=0;i<8;i++){
      const x=-330+i*47
      rect(x-8,-306,48,612,linear(x-8,0,48,0,'#251e16','#88725a','#594839'))
      for(let j=0;j<4;j++)chip(x+10,-300+j*150,33,149,pick(stone),6,3)
    }
    for (const y of [-346,294]) for(let i=0;i<5;i++)chip(-370+i*85,y,86,69,pick(stone),12,7)
    rect(-14,-287,76,574,linear(-14,0,76,0,'#2d292207','#231713dc','#0e1010'))
  })
  function flag(x,y,k) {
    at(x,y,0,()=>{
      c.scale(k,k)
      const banner = [[-74,-130],[74,-130],[70,72],[35,52],[0,130],[-35,52],[-69,78]]
      shadow(13,21,24,()=>poly(banner, '#291717','#3c261b',5))
      poly(banner,linear(-74,0,148,5,'#4a1b1a','#8e2d20','#62241f','#c4482f','#952f21','#7c291f','#4e1b14'),'#c58a43',4)
      c.save()
      c.scale(.86,.84)
      poly(banner,null,'#e1a653',2)
      c.restore()
      crest(0,-12,1.26)
      rect(-107,-135,214,21,linear(0,-135,0,21,'#2c1f17','#d7ad69','#855532','#2b1c12'))
      for(const x of [-106,106])disk(x,-125,14,'#debc74','#583d29',5)
    })
  }
  for(const x of [985,1980,3110]) flag(x,222,.95)
  for(const x of [725,2460,3460]) flag(x,H-185,.86)
  // Iron-strapped oak boxes and casks.
  const wood = ['#7a4d29','#aa7346','#9a6636','#815632','#76492c']
  function plank(x,y,w,h) {
    rect(x,y,w,h,pick(wood))
    for(let i=0;i<5;i++) {
      const t=y+r(h)
      line([[x,t],[x+w*.37,t+jitter(2)],[x+w*.85,t+jitter(2)]], i%2?'#361e137a':'#d99d565e',1+r(2))
    }
    rect(x,y,w,2,'#d7a97799')
    rect(x,y+h-3,w,3,'#211812a6')
  }
  function crate(x,y,k,a) {
    at(x,y,a,()=>{
      c.scale(k,k)
      shadow(11,28,21,()=>rect(-90,-90,180,180,'#211a15'))
      for(let i=0;i<8;i++)plank(-87,-88+i*22,174,22)
      for(let i=0;i<4;i++)at(0,0,i*pi/2,()=>{
        plank(-88,-91,176,21)
        rect(-91,-59,181,9,linear(0,-59,0,9,'#171819','#a09e83','#353534'))
        for(const x of [-72,72])disk(x,-81,4,'#423f35','#c0a472',1.5)
      })
      at(0,0,pi/4,()=>plank(-102,-9,204,21))
    })
  }
  function cask(x,y,k) {
    at(x,y,jitter(1),()=>{
      c.scale(k,k)
      shadow(17,21,25,()=>disk(0,0,70,'#32251b'))
      c.save()
      disk(0,0,64,'#473422')
      c.clip()
      for(let i=0;i<7;i++)plank(-69,-65+19*i,138,19)
      c.restore()
      disk(0,0,59,null,'#34261b',20)
      ring(65,13,16,wood)
      disk(0,0,67,null,'#948c72',6)
      disk(-27,9,10,'#b67d40','#302217',3)
    })
  }
  function scatter(x,y) {
    for(let j=0;j<38;j++) {
      const [a,b]=p(r(full),r(145))
      const q = 3+r(27)
      chip(x+a,y+b,q*1.3,q,pick(slab),q*.4,q/7)
    }
  }
  for (const [col,row,n] of [[3,2,0],[4,2,1],[11,2,2],[3,7,2],[10,7,1],[11,7,0]]) {
    const {x,y}=cells[row][col]
    scatter(x,y)
    if(n===0) crate(x,y,1.12,-.11)
    if(n===1) {cask(x-50,y-35,1);cask(x+59,y+48,.82);cask(x+69,y-65,.71)}
    if(n===2) {crate(x-19,y-22,.92,.35);cask(x+86,y+79,.9)}
  }
  for (const [col,row] of [[5,3],[9,3],[5,6],[9,6]]) {
    const {x,y}=cells[row][col]
    at(x,y,0,()=>{
      shadow(21,27,34,()=>disk(0,0,108,'#251914'))
      ring(112,38,12,stone)
      disk(0,0,82,'#140c08','#462414',6)
      ring(92,22,14,['#6a4224','#885535','#2b2626'])
      disk(0,0,67,'#4f1106','#f59d3c',4)
      for(let i=0;i<84;i++){
        const [u,v]=p(r(full),r(64))
        disk(u,v,3+r(10),pick(['#500f08','#f15215','#be3d07','#fa9109','#ffc232']),'#150e0b',2)
      }
      c.globalCompositeOperation = 'lighter'
      glow(0,-13,242,'#ffb520a0','#ec480341','#ff530000')
      glow(0,-12,113,'#ffff98fa','#ff7600b0','#ff450000')
      for(let i=0;i<29;i++){
        const [u,v]=p(r(full),r(50))
        const b=13+r(77)
        poly([[u-6,v],[u+12,v],[u+jitter(16),v-b*.47],[u-9,v-b]],'#ffc21195')
      }
      for(let i=0;i<29;i++)disk(jitter(80),-r(180),1+r(2),'#ffbd55aa')
    })
  }

  // Light through evergreens, gravel, straw and minute mineral flecks.
  for(let i=0;i<12600;i++) {
    const x=r(W), y=r(H)
    if(r()<.7 && Math.min(x,W-x,y,H-y)>420)continue
    const a=1+r(5)
    poly([[x,y],[x+a,y+a*.3],[x+a*.8,y+a],[x-a,y+.5*a]],pick(['#16130fa6','#fff5d75b','#ab803963','#d7b17e59']))
  }
  function bough(len,n) {
    line([[0,0],[0,len]],'#262310',1+n*2)
    if(n===0){
      for(let i=0;i<22;i++) {
        const y=len*r(1)
        const x=(i%2 ? 1 : -1)*(r(22)+5)*(1-y/(len*1.6))
        poly([[-3,y],[x,y+r(27)+11],[3,y+1]],pick(['#2c3919','#132611','#4c561d','#58682b','#233119','#6d782e']))
      }
    } else for(let i=0;i<6;i++) at(0,len*(i+4)/10,(i%2?1:-1)*(.48+r(.54)),()=>bough(len*(.35+r(.25)),n-1))
  }
  for(const [x,y,a,l] of [[680,0,-.4,302],[1175,-40,.5,222],[3000,-15,-.5,240],[W,534,1.24,240],
      [75,H,pi+.72,325],[1420,H,pi+.21,236],[W-260,H,pi-.44,336],[0,1944,-1.23,277]]) {
    at(x,y,a,()=>{
      glow(0,l*.4,l*1.6,'#051512bb','#11181982','#11181600')
      bough(l,3)
    })
  }
  c.save()
  c.globalCompositeOperation = 'multiply'
  rect(0,0,W,H,linear(0,-600,W*.72,H,'#ffc794','#fff7db','#f5ede6','#c7d2df'))
  const v=gradient(c.createRadialGradient(X,Y,600,X,Y,2380),['#ffffff','#fff9f3','#a0a4af','#677680'])
  rect(0,0,W,H,v)
  c.restore()
  // Independently seeded octaves of grain at 2, 5, 15, 44 and 158 pixels
  // keep both the overview and the close-up useful without resampling art.
  const data = c.getImageData(0,0,W,H)
  const a = data.data, values = new Float32Array(W * H)
  function octave(scale, amplitude) {
    const w=Math.ceil(W/scale)+1, h=Math.ceil(H/scale)+1
    const noise = Float32Array.from({ length:w*h }, () => jitter(amplitude))
    for(let y=0;y<H;y++) {
      const row = Math.floor(y / scale), fy=y/scale-row
      for(let x=0;x<W;x++){
        const col=Math.floor(x/scale), f=x/scale-col, off=row*w+col
        const u=noise[off]*(1-f)+noise[off+1]*f
        const b=noise[off+w]*(1-f)+noise[off+w+1]*f
        values[y*W+x] += u*(1-fy)+b*fy
      }
    }
  }
  for(const [s,k] of [[2,13],[5,11],[15,11],[44,12],[158,16],[490,16]])octave(s,k)
  for(let i=0;i<values.length;i++) {
    const t = i*4
    const light = Math.min(1,(a[t]+a[t+1])*.005)
    const f = values[i]
    const bump = f - (values[i-W-1] ?? f)
    const n = light*(f+bump*.51+jitter(8))
    a[t]+= n*1.08
    a[t+1]+= n
    a[t+2]+= n*.86
  }
  c.putImageData(data,0,0)
  return board.toDataURL('image/jpeg',.939)
}
