#!/data/data/com.termux/files/usr/bin/bash
# Link fixo sem aviso: geysson96-star.github.io/ponto-gobox leva ao endereço atual do túnel do
# Cloudflare (que não mostra tela de aviso, mas muda quando o S23 reinicia). Roda pelo cron:
# quando o endereço muda, atualiza o ramo gh-pages do GitHub.
U=$(grep -ho 'https://[a-z0-9-]*\.trycloudflare\.com' ~/.pm2/logs/tunel-out.log ~/.pm2/logs/tunel-error.log 2>/dev/null | tail -1)
[ -n "$U" ] || exit 0
[ "$(curl -s -o /dev/null -w %{http_code} --max-time 15 "$U/saude")" = "200" ] || exit 0
[ "$U" = "$(cat ~/.link-publicado 2>/dev/null)" ] && exit 0
D="$HOME/gh-pages"
if [ ! -d "$D/.git" ]; then git clone -q -b gh-pages --depth 1 "$(git -C ~/gobox-consulta remote get-url origin)" "$D" || exit 1; fi
cd "$D" && git fetch -q origin gh-pages && git reset -q --hard origin/gh-pages
sed -i "s#var base = '[^']*'#var base = '$U'#; s#id=\"ir\" href=\"[^\"]*\"#id=\"ir\" href=\"$U/\"#" index.html
cp index.html 404.html
git add -A && git -c user.name="S23 GoBox" -c user.email="s23@gobox.local" commit -qm "Link do site: $U" && git push -q origin gh-pages && echo "$U" > ~/.link-publicado && echo "publicado: $U"
