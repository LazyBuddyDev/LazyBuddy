import sizes from './typography.json' with {type:'json'};
export {sizes};
export function fontSizeStyle(value:unknown){
  const selected=value&&typeof value==='object'?value as Record<string,unknown>:{};
  return sizes.flatMap(spec=>{
    const size=selected[spec.id];
    return typeof size==='number'&&Number.isInteger(size)&&size>=spec.min&&size<=spec.max?[`--font-${spec.id}:${size}px`]:[];
  }).join(';');
}
