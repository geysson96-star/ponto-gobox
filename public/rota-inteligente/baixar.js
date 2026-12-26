// O botão leva sempre ao endereço da versão mais nova (o mesmo que o app usa para se atualizar).
fetch('/rota-inteligente/versao.json?t=' + Date.now()).then(function (r) { return r.json(); }).then(function (v) {
  if (v && typeof v.apk === 'string' && /^https:\/\//.test(v.apk)) document.getElementById('baixar').href = v.apk;
}).catch(function () {});
