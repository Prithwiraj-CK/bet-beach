import React from 'react';
import type {ReactNode} from 'react';

/** One wrapping layout for contextual actions, for whatever is nearby. */
export function ContextActions({children}:{children?:ReactNode}){
 return React.createElement('div',{className:'prompt',id:'context-actions'},children);
}
