import { authSettings } from './auth-ui.js';
import { requestJSON } from './network.js';
const form=document.querySelector('form'), password=document.getElementById('password'), submit=document.getElementById('submit'), error=document.getElementById('error');
document.getElementById('show').onclick=()=>{password.type=password.type==='password'?'text':'password';document.getElementById('show').textContent=password.type==='password'?'Show':'Hide';};
const email=document.getElementById('admin-email');
authSettings.then(({admin})=>{
  if(admin) {
    document.getElementById('email-entry').hidden=false;
    email.disabled=false;
    email.required=true;
    document.getElementById('hint').textContent='Use your administrator email and password.';
    document.getElementById('forget').hidden=false;
  }
  submit.disabled=false;
});
form.onsubmit=async e=>{e.preventDefault();if(submit.disabled)return;submit.disabled=true;error.textContent='';try{const {data}=await requestJSON('/api/admin-session',{method:'POST',headers:{'Content-Type':'application/json','x-studio-browser':'1'},body:JSON.stringify({password:password.value,...(email.disabled?{}:{email:email.value.trim()})})},60000);if(data.token!=='browser')throw Error('Sign-in not confirmed.');form.reset();for(const key of ['selectedStudio','studioPage','openStudioOnce'])sessionStorage.removeItem(key);sessionStorage.setItem('studioSession','browser');sessionStorage.setItem('studioAdminEntry','1');const target=sessionStorage.getItem('infrastructureReturn')==='1'?'/admin/infrastructure':'/';sessionStorage.removeItem('infrastructureReturn');location.replace(target);}catch(e){error.textContent=e.message;}finally{submit.disabled=false;}};
