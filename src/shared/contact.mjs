export const contacts = {
  author: {title:'联系作者', label:'作者 QQ', number:'1198320557'},
  feedback: {title:'Bug 反馈', label:'反馈 QQ 群', number:'831095482'},
};

export async function copyContact(key) {
  const {number,label}=contacts[key];
  try {
    await navigator.clipboard.writeText(number);
    return true;
  } catch {
    const input=document.createElement('textarea');
    input.value=number;
    input.style.cssText='position:fixed;left:-9999px;top:0';
    document.body.append(input);
    try {input.select();if(document.execCommand('copy'))return true;}
    finally {input.remove();}
    window.prompt(label,number);
    return false;
  }
}
