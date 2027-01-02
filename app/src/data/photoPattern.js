// Build a long toroidal motif from unique photography assets. The GPU still
// allocates only one texture layer per source; increasing the pattern merely
// increases the small integer lookup texture. Every position uses the same
// geometry and index contract as the worker.
const wrap = (n, size) => ((n % size) + size) % size;
const directions = [[1,0],[0,1],[1,1],[-1,1]];

function rng(seed) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

export function buildPhotoPattern(tiles, seed = (Math.random() * 4294967296) >>> 0) {
  const unique = [...new Map(tiles.map(tile => [tile.slug, tile])).values()];
  const n = unique.length;
  if (!n) return { columns:0, rows:0, cells:[] };
  // Larger than the physical viewport even at 60%, so the same periodic
  // motif cannot be seen twice across one screen at ordinary aspect ratios.
  const columns = Math.max(21, Math.ceil(Math.sqrt(n * 7 * 1.35)));
  const rows = Math.max(17, Math.ceil(n * 7 / columns));
  const count = columns * rows;
  const random = rng(seed);
  const ids = new Int32Array(count).fill(-1);
  const usage = new Uint16Array(n);
  const pairs = directions.map(() => new Set());
  const at = (x,y) => ids[wrap(y,rows)*columns+wrap(x,columns)];
  for (let i=0; i<count; i++) {
    const x=i%columns, y=Math.floor(i/columns);
    const nearby = new Set(), close = new Set();
    for (let dy=-2;dy<=2;dy++) for (let dx=-2;dx<=2;dx++) {
      if (!dx && !dy) continue;
      const id=at(x+dx,y+dy);
      if(id<0) continue;
      nearby.add(id);
      if(Math.max(Math.abs(dx),Math.abs(dy))<=1) close.add(id);
    }
    // Already-placed neighbors include wraparound seams; directed pairs are
    // tracked separately for horizontal, vertical and both diagonal axes.
    const edges = directions.map(([dx,dy])=>[at(x-dx,y-dy),at(x+dx,y+dy)]);
    const repeatsPair = id => edges.some(([prior,next],dir) =>
      (prior>=0 && pairs[dir].has(prior*n+id)) ||
      (next>=0 && pairs[dir].has(id*n+next)));
    const ordered = Array.from({length:n},(_,id)=>({id,priority:usage[id]+random()}))
      .sort((a,b)=>a.priority-b.priority).map(c=>c.id);
    // Prefer strict radius-two and pair constraints; graceful degradation
    // allows a tiny album (which cannot satisfy all constraints) to render.
    const id=ordered.find(id=>!nearby.has(id)&&!repeatsPair(id))
      ?? ordered.find(id=>!close.has(id)&&!repeatsPair(id))
      ?? ordered.find(id=>!close.has(id)) ?? ordered[0];
    ids[i]=id;usage[id]++;
    edges.forEach(([prior,next],dir)=>{
      if(prior>=0) pairs[dir].add(prior*n+id);
      if(next>=0) pairs[dir].add(id*n+next);
    });
  }
  return { columns, rows, cells:Array.from(ids,id=>unique[id]) };
}
