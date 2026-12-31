export type ContactKey='author'|'feedback';
export const contacts:Record<ContactKey,{title:string;label:string;number:string}>;
export function copyContact(key:ContactKey):Promise<boolean>;
