export type ErrorFrame={file:string;function:string;line:number};

// Keep locations only: browser stacks may include full URLs or private paths.
export function errorFrames(stack:string):ErrorFrame[]{
  return stack.split('\n').slice(1).flatMap(row=>{
    const match=row.match(/^\s*at\s+(?:(.*?)\s+\()?((?:https?:\/\/|file:\/\/\/|\/|[A-Za-z]:\\).*?):(\d+):\d+\)?\s*$/);
    if(!match)return [];
    const file=match[2].split(/[?#]/)[0].split(/[\\/]/).pop()??'';
    if(!/^[a-zA-Z0-9_.-]{1,128}$/.test(file))return [];
    return [{file,function:(match[1]??'anonymous').replace(/[^a-zA-Z0-9_<>.:$-]/g,'_').slice(0,128),line:Number(match[3])}];
  }).slice(0,6);
}
export function stackText(frames:ErrorFrame[]):string{
  return '前端通知堆栈：\n'+frames.map(f=>`  ${f.file}:${f.line}（${f.function}）`).join('\n');
}
