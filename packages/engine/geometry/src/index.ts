export type Matrix = [number, number, number, number, number, number];
export type Point = { x:number; y:number };
export type Rect = { x:number; y:number; width:number; height:number };
export type PathCommand = { command:'M'|'L'|'C'|'Q'|'Z'; values:number[] };
export type PathData = { commands:PathCommand[]; windingRule:'NONZERO'|'EVENODD' };
export const identityMatrix = ():Matrix => [1,0,0,1,0,0];
export function multiplyMatrix(a:Matrix,b:Matrix):Matrix { return [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]]; }
export function translateMatrix(x:number,y:number):Matrix { return [1,0,0,1,x,y]; }
export function scaleMatrix(x:number,y:number=x):Matrix { return [x,0,0,y,0,0]; }
export function rotateMatrix(radians:number):Matrix { const c=Math.cos(radians),s=Math.sin(radians); return [c,s,-s,c,0,0]; }
export function applyMatrix(m:Matrix,p:Point):Point { return {x:m[0]*p.x+m[2]*p.y+m[4],y:m[1]*p.x+m[3]*p.y+m[5]}; }
export function transformRect(m:Matrix,r:Rect):Rect { const pts=[applyMatrix(m,{x:r.x,y:r.y}),applyMatrix(m,{x:r.x+r.width,y:r.y}),applyMatrix(m,{x:r.x+r.width,y:r.y+r.height}),applyMatrix(m,{x:r.x,y:r.y+r.height})]; const xs=pts.map(p=>p.x), ys=pts.map(p=>p.y); const x=Math.min(...xs), y=Math.min(...ys); return {x,y,width:Math.max(...xs)-x,height:Math.max(...ys)-y}; }
export function unionRect(a:Rect,b:Rect):Rect { const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y),right=Math.max(a.x+a.width,b.x+b.width),bottom=Math.max(a.y+a.height,b.y+b.height); return {x,y,width:right-x,height:bottom-y}; }
export function intersectsRect(a:Rect,b:Rect):boolean { return a.x < b.x+b.width && a.x+a.width > b.x && a.y < b.y+b.height && a.y+a.height > b.y; }
export function pathBounds(path:PathData):Rect { const values=path.commands.flatMap(c=>c.values); if(values.length<2) return {x:0,y:0,width:0,height:0}; const xs:number[]=[],ys:number[]=[]; for(let i=0;i<values.length;i+=2){xs.push(values[i]!);ys.push(values[i+1]!)} const x=Math.min(...xs),y=Math.min(...ys); return {x,y,width:Math.max(...xs)-x,height:Math.max(...ys)-y}; }
