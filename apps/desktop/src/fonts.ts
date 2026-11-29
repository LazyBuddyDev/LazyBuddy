import {invoke} from '@tauri-apps/api/core';
export type ImportedFont={id:string;name:string};
let prepared:{id:string;promise:Promise<FontFace>}|undefined;
let current:FontFace|null=null;
export function prepareFont(id:string|null):Promise<FontFace|null>{
  if(!id)return Promise.resolve(null);
  if(prepared?.id!==id){
    const promise=invoke<ArrayBuffer|number[]>('font_read',{id}).then(bytes=>{
      const buffer=bytes instanceof ArrayBuffer?bytes:Uint8Array.from(bytes).buffer;
      return new FontFace(`LazyBuddy_${id}`,buffer).load();
    }).catch(error=>{if(prepared?.id===id)prepared=undefined;throw error;});
    prepared={id,promise};
  }
  return prepared.promise;
}
export function activateFont(face:FontFace|null){
  if(face)document.fonts.add(face);
  if(current&&current!==face)document.fonts.delete(current);
  current=face;
  if(face)document.documentElement.style.setProperty('--app-code-font',`"${face.family}", "Segoe UI Variable Text", "Microsoft YaHei UI", sans-serif`);
  else document.documentElement.style.removeProperty('--app-code-font');
  document.documentElement.style.fontFamily=face?`"${face.family}", "Segoe UI Variable Text", "Microsoft YaHei UI", sans-serif`:'';
}
