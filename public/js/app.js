
(function(){
  var b=document.querySelector('.menu-btn'),n=document.getElementById('menu');
  if(b&&n){b.addEventListener('click',function(){var o=n.classList.toggle('open');b.setAttribute('aria-expanded',o);b.textContent=o?'Cerrar':'Menú';});}
  function setErr(f,on,txt){f.classList.toggle('err',on);var i=f.querySelector('input,select,textarea');if(i){i.setAttribute('aria-invalid',on);}
    var m=f.querySelector('.msg');if(m&&txt)m.textContent=txt;}
  var rules={
    req:function(v){return v.trim()!==''},
    email:function(v){return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)},
    cedula:function(v){return /^\d{6,10}$/.test(v)},
    adult:function(v){if(!v)return false;var d=new Date(v),t=new Date();var a=t.getFullYear()-d.getFullYear();var m=t.getMonth()-d.getMonth();if(m<0||(m===0&&t.getDate()<d.getDate()))a--;return a>=18&&a<=100},
    pos:function(v){return /^\d+$/.test(v)&&parseInt(v,10)>0},
    min8:function(v){return v.length>=8}
  };
  document.querySelectorAll('form[data-validate]').forEach(function(form){
    function check(f){var i=f.querySelector('input,select,textarea');if(!i)return true;
      var rs=(f.getAttribute('data-rules')||'').split(',').filter(Boolean);
      for(var k=0;k<rs.length;k++){if(!rules[rs[k]](i.value)){setErr(f,true,f.getAttribute('data-msg-'+rs[k])||'Dato no válido.');return false;}}
      setErr(f,false);return true;}
    form.querySelectorAll('.field[data-rules]').forEach(function(f){var i=f.querySelector('input,select,textarea');i.addEventListener('blur',function(){check(f)});});
    form.addEventListener('submit',function(e){e.preventDefault();var ok=true,first=null;
      form.querySelectorAll('.field[data-rules]').forEach(function(f){if(!check(f)){ok=false;if(!first)first=f.querySelector('input,select,textarea');}});
      var sum=document.getElementById('summary');
      if(!ok){if(sum){sum.hidden=false;}if(first)first.focus();return;}
      if(sum)sum.hidden=true;
      if(form.getAttribute('data-api')==='true'){return;} // la página propia envía a la API
      var go=form.getAttribute('data-next');if(go){location.href=go;}
      else{var ok2=document.getElementById('ok');if(ok2){ok2.hidden=false;ok2.focus();}}
    });
  });
  var t=document.getElementById('toggle-pw');
  if(t){t.addEventListener('click',function(){var p=document.getElementById('clave');var s=p.type==='password';p.type=s?'text':'password';t.textContent=s?'Ocultar':'Mostrar';t.setAttribute('aria-pressed',s);});}
  // Estados de demostración para capturas: ?estado=error
  var q=new URLSearchParams(location.search).get('estado');
  if(q==='error'){
    document.querySelectorAll('.field[data-rules]').forEach(function(f){var d=f.getAttribute('data-demo');if(d!==null){setErr(f,true,d||null);}});
    var s=document.getElementById('summary');if(s)s.hidden=false;
  }
  if(q==='ok'){var o=document.getElementById('ok');if(o)o.hidden=false;}
  // Helper compartido para llamar a la API del servidor.
  window.api = async function(path, opts = {}) {
    const res = await fetch("/api" + path, {
      headers: { "Content-Type": "application/json", ...opts.headers },
      ...opts,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    });
    let data = null;
    const text = await res.text();
    try { data = JSON.parse(text); } catch (e) { data = text; }
    // Sesión expirada o inexistente: volver al login (excepto en el propio login).
    if (res.status === 401 && path !== '/login') {
      location.href = '/index.html';
    }
    if (!res.ok) {
      const err = new Error(data && data.mensaje ? data.mensaje : "Error " + res.status);
      err.data = data;
      throw err;
    }
    return data;
  };
  // Cerrar sesión desde cualquier página (enlaces con [data-logout]).
  document.querySelectorAll('[data-logout]').forEach(function(a){
    a.addEventListener('click', function(e){
      e.preventDefault();
      window.api('/logout', { method: 'POST' }).catch(function(){}).then(function(){
        location.href = 'index.html';
      });
    });
  });
})();
