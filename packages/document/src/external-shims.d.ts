declare module 'loro-crdt/nodejs/index.js' {
  export type TreeID = string;
  export type Value = any;
  export class VersionVector { constructor(value: Map<string, number> | Uint8Array | undefined | null); static decode(bytes: Uint8Array): VersionVector; encode(): Uint8Array; toJSON(): Map<string, number>; }
  export type LoroEventBatch = { by:'local'|'import'|'checkout'; origin?:string; events:any[] };
  export function decodeImportBlobMeta(bytes: Uint8Array, checkChecksum: boolean): { partialStartVersionVector: VersionVector };
  export class LoroText { length:number; insert(index:number,value:string):void; splice(index:number,length:number,value:string):string; delete(index:number,length:number):void; update(text:string,options?:any):void; unmark(range:{start:number;end:number},key:string):void; mark(range:{start:number;end:number},key:string,value:any):void; toString():string; toDelta():any[]; }
  export class LoroMap { get(key:string): any; set(key:string,value:any):void; delete(key:string):void; setContainer(key:string,child:any):any; ensureMergeableMap(key:string):LoroMap; ensureMergeableText(key:string):LoroText; entries(): [string,any][]; toJSON():any; }
  export class LoroDoc { constructor(); readonly peerIdStr:string; setPeerId(id:number|string):void; configDefaultTextStyle(style:{expand:string}):void; configTextStyle(styles:Record<string,{expand:string}>):void; getTree(name:string):any; getMap(name:string):LoroMap; subscribe(listener:any):any; setNextCommitOrigin(origin:string):void; getPendingTxnLength():number; commit(options?:any):void; export(options:any):Uint8Array; import(bytes:Uint8Array):{ pending?:Map<string,unknown>|null }; toJSON():any; memoryStats():any; free():void; static fromSnapshot(bytes:Uint8Array):LoroDoc; oplogVersion():VersionVector; }
  export class UndoManager { constructor(doc:LoroDoc,config:any); groupStart():void; groupEnd():void; undo():boolean; redo():boolean; peer():string; clear():void; free():void; }
}
