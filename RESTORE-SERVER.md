# Hitno vraćanje servera (500 greška)

Na svom računaru:

```bash
git clone https://github.com/stefke1010/eldnevnik.github.io.git
cd eldnevnik.github.io
git checkout 84cef379388198a18181d20cb1375b82c5cc174d -- server.js
git add server.js
git commit -m "Restore working server.js (fix 500)"
git push origin main
```

Ili na GitHub web:
1. Otvori https://github.com/stefke1010/eldnevnik.github.io/commits/main
2. Nađi commit pre bootstrap izmene
3. Restore server.js iz tog commita
