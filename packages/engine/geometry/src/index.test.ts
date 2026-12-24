import { describe,expect,it } from 'vitest';
import { multiplyMatrix,rotateMatrix,transformRect } from './index.js';
describe('geometry',()=>{it('composes transforms',()=>{expect(multiplyMatrix([1,0,0,1,2,3],[1,0,0,1,4,5])).toEqual([1,0,0,1,6,8])});it('bounds rotated rect',()=>{const r=transformRect(rotateMatrix(Math.PI/2),{x:0,y:0,width:10,height:20});expect(r.width).toBeCloseTo(20);expect(r.height).toBeCloseTo(10)})});
