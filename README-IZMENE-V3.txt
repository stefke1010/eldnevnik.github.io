IZMENE (12.12.2026)

BRZINA
- Server: kompresija odgovora (paket "compression" -> pokreni npm install), keš profila/prava/pregleda/učenika u memoriji,
  upiti za pristup odeljenju idu paralelno, duže keširanje slika i CSS/JS.
- Header/filteri se crtaju ODMAH iz sačuvanog pregleda (osvežavanje ide u pozadini), predmeti se više ne učitavaju posebnim zahtevom.
- Imenik: lista učenika se prikazuje odmah iz keša pa se tiho osveži. Stranica učenika šalje sve zahteve istovremeno.
- Preporuka: jednom pokreni supabase-migracija.sql u Supabase SQL Editoru (kolona avatar_url + indeksi).

ADMINISTRACIJA
- Dugme/forma "Dodaj školu" uklonjena — škole se unose samo u Supabase (tabela schools).
- Dodavanje korisnika, dodavanje učenika i profilne slike učenika: SAMO uloga АДМИНИСТРАТОР (proverava se i na serveru).
  Директор i наставник to više ne mogu. "Подешавања" link je skriven svima osim administratoru.

PROFILNE SLIKE UČENIKA
- Administrator: stranica učenika -> "Промени слику" / "Уклони"; slika se pri dodavanju učenika u Imeniku može dodati odmah.
- Slika se smanji u pregledaču (320x320), čuva u Supabase Storage bucket "student-avatars" (pravi se automatski);
  ako Storage nije dostupan, čuva se kao mali data-URL u students.avatar_url.

HEADER
- Dropdown-ovi u headeru (Škola/Godina/Odeljenje/Predmet) nemaju border.

POKRETANJE: zadrži svoj .env, pa: npm install && npm start
