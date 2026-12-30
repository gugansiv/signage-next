import { requestJSON } from './network.js';

export const authSettings = requestJSON('/api/health', {cache:'no-store'}, 10000)
  .then(({data})=>({
    enabled: data.supabaseAuthConfigured === true,
    admin: data.supabaseAdminConfigured === true,
  }))
  .catch(()=>({enabled:false, admin:false}));

export function linked(user) {
  return Boolean(user?.authLinked || user?.authProvider === 'supabase');
}

function post(path, values) {
  return requestJSON('/api/auth/' + path, {
    method:'POST',
    headers:{'Content-Type':'application/json','x-studio-browser':'1'},
    body:JSON.stringify(values),
  },60000);
}

export function recoveryUI({form,dialog,label}) {
  function forgot(email='', admin=false) {
    form('Forgot password?', '<p>Enter the email linked to your account.</p>' +
      label('Email address', '<input required name="email" type="email" maxlength="254" autocomplete="email">'),
      'Send reset link', async (fields)=>{
        await post('forgot-password',{email:fields.get('email').trim()});
        dialog('Check your email','<p>If the address matches an eligible account, you’ll receive a link to reset your password. Check your spam folder too.</p>' +
          (admin?'<a href="/admin">Return to administrator sign in</a>':''));
      });
    const input=document.querySelector('#editor input[name=email]');
    if(email?.includes('@'))input.value=email;
    input.focus();
  }
  function openLink() {
    const hash=location.hash;
    if (!/^#(?:auth-recovery(?:\?|$)|forgot-password$|access_token=|error=|error_code=)/.test(hash)) return false;
    history.replaceState(history.state,'',location.pathname+location.search);
    if(hash==='#forgot-password'){
      forgot('',true);
    } else if(hash.startsWith('#access_token=')){
      // Studio sessions are issued by the Worker. Never retain provider tokens.
      dialog('Email verified','<p>Sign in to Studio to continue.</p>');
    } else {
      const params=new URLSearchParams(hash.split('?')[1]||'');
      const token_hash=params.get('token_hash'), type=params.get('type');
      if(!['recovery','invite'].includes(type)||!token_hash||!/^[-_a-zA-Z0-9]{24,256}$/.test(token_hash)) {
        dialog('Link unavailable','<p>Request a new password reset or ask your business owner to resend the invitation.</p>');
        return true;
      }
      const password=(name,title)=>label(title,'<input name="'+name+'" type="password" autocomplete="new-password" required minlength="12" maxlength="256">');
      form(type==='invite'?'Accept invitation':'Reset password',
        '<p>Choose a password of 12–256 characters.</p>'+password('password','New password')+password('confirm','Confirm new password'),
        'Save password',async(fields)=>{
          const value=fields.get('password');
          if(value!==fields.get('confirm'))throw Error('The passwords do not match.');
          await post('reset-password',{type,token_hash,password:value});
          dialog('Password saved','<p>Use your new password to sign in.</p><a href="/">Studio sign in</a> · <a href="/admin">Administrator sign in</a>');
        });
      document.querySelector('#editor input[name=password]').focus();
    }
    return true;
  }
  return {forgot,openLink};
}
