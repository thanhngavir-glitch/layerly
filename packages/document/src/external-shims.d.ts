declare module 'loro-crdt/nodejs/index.js' {
  export type TreeID = string;
  export type Value = any;
  export type VersionVector = any;
  export const VersionVector: { decode(bytes: Uint8Array): VersionVector };
  export type LoroEventBatch = { by:'local'|'import'|'checkout'; origin?:string; events:any[] };
  export class LoroText { length:number; insert(index:number,value:string):void; splice(index:number,length:number,value:string):string; mark(range:{start:number;end:number},key:string,value:any):void; toString():string; toDelta():any[]; }
  export class LoroMap { get(key:string): any; set(key:string,value:any):void; setContainer(key:string,child:any):any; ensureMergeableMap(key:string):LoroMap; ensureMergeableText(key:string):LoroText; entries(): [string,any][]; toJSON():any; }
  export class LoroDoc { constructor(); readonly peerIdStr:string; setPeerId(id:number):void; getTree(name:string):any; getMap(name:string):LoroMap; subscribe(listener:any):any; setNextCommitOrigin(origin:string):void; getPendingTxnLength():number; commit(options?:any):void; export(options:any):Uint8Array; import(bytes:Uint8Array):any; memoryStats():any; free():void; static fromSnapshot(bytes:Uint8Array):LoroDoc; oplogVersion():VersionVector; }
  export class UndoManager { constructor(doc:LoroDoc,config:any); groupStart():void; groupEnd():void; undo():boolean; redo():boolean; peer():string; free():void; }
}
declare module 'zod' { export const z:any; export namespace z { // eslint-disable-next-line @typescript-eslint/no-unused-vars
 type infer<_T> = any; } }
