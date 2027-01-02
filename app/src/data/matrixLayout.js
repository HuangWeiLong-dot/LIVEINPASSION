// A fixed cubic lattice, populated only by actual observations. Allocate
// antipodal pairs first, balancing the six slices of each axis and choosing
// the most widely separated remaining pair. No phantom cells are rendered.
export function balancedMatrixSlots(count, size = 6, bound = 3.45, reserveCenter = false) {
  const n = Math.max(0, Math.min(size ** 3, Math.trunc(count)));
  if (!n) return [];
  const last = size - 1;
  const vector = (gx, gy, gz) => ({
    gx, gy, gz,
    x: (gx / last * 2 - 1) * bound,
    y: (gy / last * 2 - 1) * bound,
    z: (gz / last * 2 - 1) * bound,
  });
  const center = vector(last / 2, last / 2, last / 2);
  if (n === 1) return [reserveCenter ? vector(Math.floor(last / 2), Math.floor(last / 2), Math.floor(last / 2)) : center];
  const pairs = [];
  for (let x = 0; x < size; x++) for (let y = 0; y < size; y++) for (let z = 0; z < size; z++) {
    const index = (x * size + y) * size + z;
    const opposite = ((last - x) * size + last - y) * size + last - z;
    if (index >= opposite) continue;
    const a = vector(x, y, z), b = vector(last - x, last - y, last - z);
    pairs.push({ a, b, index, nearest: n % 2 ? a.x ** 2 + a.y ** 2 + a.z ** 2 : Infinity });
  }
  const result = n % 2 && !reserveCenter ? [center] : [];
  const counts = Array.from({ length: 3 }, () => new Uint16Array(size));
  const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
  function balance(pair) {
    let score = 0;
    for (const [axis, key] of ['gx','gy','gz'].entries()) {
      score += counts[axis][pair.a[key]] + counts[axis][pair.b[key]];
    }
    return score;
  }
  while (result.length + 1 < n && pairs.length) {
    let best = 0, bestBalance = Infinity, bestSpread = -1;
    for (let i = 0; i < pairs.length; i++) {
      const pair = pairs[i], load = balance(pair);
      const spread = Math.min(pair.nearest, dist2(pair.a, pair.b));
      if (load < bestBalance || (load === bestBalance && spread > bestSpread + 1e-9)) {
        best = i; bestBalance = load; bestSpread = spread;
      }
    }
    const chosen = pairs.splice(best, 1)[0];
    result.push(chosen.a, chosen.b);
    for (const [axis, key] of ['gx','gy','gz'].entries()) {
      counts[axis][chosen.a[key]]++; counts[axis][chosen.b[key]]++;
    }
    for (const pair of pairs) pair.nearest = Math.min(pair.nearest,
      dist2(pair.a, chosen.a), dist2(pair.a, chosen.b),
      dist2(pair.b, chosen.a), dist2(pair.b, chosen.b));
  }
  if (result.length < n && reserveCenter) {
    // A genuine central aggregate occupies the origin. An odd observation
    // count uses one additional interior lattice position, not a duplicate
    // node at the aggregate or an empty placeholder on an exterior face.
    const candidates=pairs.flatMap(pair=>[pair.a,pair.b]);
    const interior=candidates.filter(p=>['gx','gy','gz'].every(k=>p[k]>0&&p[k]<last));
    const pool=interior.length?interior:candidates;
    const load=p=>['gx','gy','gz'].reduce((sum,key,axis)=>sum+counts[axis][p[key]],0);
    pool.sort((a,b)=>load(a)-load(b)||dist2(a,center)-dist2(b,center)||a.gx-b.gx||a.gy-b.gy||a.gz-b.gz);
    if(pool[0])result.push(pool[0]);
  }
  return result.sort((a, b) => b.gy - a.gy || a.gz - b.gz || a.gx - b.gx);
}


// Keep the geometric lattice and scatter each metric across it. Round-robin
// proportional allocation and farthest same-colour separation avoid stripes
// without introducing randomness or changing a record's identity.
export function distributeMatrixColors(nodes, slots) {
  const groups=new Map();
  for(const n of nodes){
    if(!groups.has(n.layer))groups.set(n.layer,{layer:n.layer,items:[],used:[],slices:Array.from({length:3},()=>new Uint16Array(6))});
    groups.get(n.layer).items.push(n);
  }
  const buckets=[...groups.values()].sort((a,b)=>a.layer-b.layer);
  buckets.forEach(g=>g.items.sort((a,b)=>a.dayIndex-b.dayIndex));
  const free=[...slots],out=new Map();
  const distance=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2+(a.z-b.z)**2;
  const axes=['gx','gy','gz'];
  while(free.length){
    const group=buckets.filter(g=>g.used.length<g.items.length).sort((a,b)=>a.used.length/a.items.length-b.used.length/b.items.length||b.items.length-a.items.length||a.layer-b.layer)[0];
    if(!group)break;
    let best=0,score=-Infinity;
    for(let i=0;i<free.length;i++){
      const slot=free[i];
      const nearest=group.used.length?Math.min(...group.used.map(p=>distance(p,slot))):slot.x**2+slot.y**2+slot.z**2;
      const sliceLoad=axes.reduce((sum,k,axis)=>sum+(group.slices[axis][slot[k]]||0),0);
      const noise=Math.sin((slot.gx+1)*127.1+(slot.gy+1)*311.7+(slot.gz+1)*74.7+group.layer*19.19)*.12;
      const value=Math.min(nearest,48)-sliceLoad*2.5+noise;
      if(value>score){score=value;best=i;}
    }
    const slot=free.splice(best,1)[0],node=group.items[group.used.length];
    out.set(node.index,slot);group.used.push(slot);
    axes.forEach((key,axis)=>{if(Number.isInteger(slot[key]))group.slices[axis][slot[key]]++;});
  }
  return out;
}
