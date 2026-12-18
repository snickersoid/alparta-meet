#!/bin/bash
# usage: set-backend-port.sh 3471 - changes the backend port in nginx (upstream meet_backend), runs nginx -t and reloads
P=$1; [[ "$P" =~ ^[0-9]+$ ]] || { echo usage; exit 1; }
F=/etc/nginx/sites-available/meet.alparta.ru
cp $F $F.bak-$(date +%s)
sed -i -E "s|(upstream meet_backend \{ server 127.0.0.1:)[0-9]+|\1$P|" $F
nginx -t && systemctl reload nginx && echo ok
