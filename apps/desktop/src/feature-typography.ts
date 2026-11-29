import registry from './feature-typography.json' with {type:'json'};
export {registry};
export type Feature = keyof typeof registry;
export type FeatureFontSizes = Partial<Record<Feature,Record<string,number>>>;
export function featureFontStyle(feature:Feature,value:Record<string,number>={}){
  return registry[feature].flatMap(spec=>{
    const size=value[spec.id];
    return Number.isInteger(size)&&size>=spec.min&&size<=spec.max?[`--feature-${spec.id}:${size}px`]:[];
  }).join(';');
}
