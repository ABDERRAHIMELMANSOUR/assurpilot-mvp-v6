# AssurPilot — MVP v6

Plateforme de gestion des appels entrants pour assurances (marché français).

Next.js 14 (App Router) · Prisma 5 · PostgreSQL · NextAuth (JWT) · Tailwind CSS.

---

## Démarrage rapide

```bash
# 1. Configurer l'environnement
cp .env.example .env    # puis renseigner DATABASE_URL / DIRECT_URL / NEXTAUTH_SECRET

# 2. Installer les dépendances (déclenche `prisma generate` via postinstall)
npm install

# 3. Initialiser la base + données de test
npm run db:push && npm run db:seed

# 4. Lancer
npm run dev
```

Ouvrir **http://localhost:3000**

> La base est PostgreSQL. Pour du local rapide : `docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:16`.

---

## Déploiement sur Vercel

1. **Base de données** — provisionner un PostgreSQL managé (Vercel Postgres, Neon,
   Supabase…). Récupérer deux chaînes de connexion :
   - la chaîne **poolée** (PgBouncer / pooler) → `DATABASE_URL`
   - la chaîne **directe** → `DIRECT_URL`

   Les fonctions serverless ouvrent une connexion par cold start : sans pooler,
   la base sature. Ajouter `?pgbouncer=true&connection_limit=1` à `DATABASE_URL`
   si le pooler est en mode transaction.

2. **Variables d'environnement** (Project Settings → Environment Variables) :

   | Variable          | Obligatoire | Rôle                                            |
   |-------------------|-------------|-------------------------------------------------|
   | `DATABASE_URL`    | oui         | Connexion poolée utilisée à l'exécution         |
   | `DIRECT_URL`      | oui         | Connexion directe pour `prisma migrate`/`db push` |
   | `NEXTAUTH_SECRET` | oui         | Signature des JWT (`openssl rand -base64 32`)   |
   | `NEXTAUTH_URL`    | non         | Déduit par Vercel ; à fixer sur domaine custom  |

3. **Build** — aucune configuration spécifique n'est nécessaire : le script
   `postinstall` exécute `prisma generate` à chaque déploiement, ce qui garantit
   un client Prisma à jour (le cache de dépendances de Vercel ne le régénère pas
   tout seul).

4. **Schéma** — appliquer le schéma à la base avant le premier déploiement :
   `npm run db:push` (ou `npm run db:deploy` avec des migrations versionnées).

---

## Comptes de test

Créés par `npm run db:seed` :

| Rôle           | Email                            | Mot de passe |
|----------------|----------------------------------|--------------|
| Administrateur | admin@assurpilot.fr              | admin123     |
| Superviseur    | coach@assurpilot.fr              | coach123     |
| Conseiller 1   | marie.laurent@assurpilot.fr      | agent123     |
| Conseiller 2   | pierre.durand@assurpilot.fr      | agent123     |

---

## Pages disponibles

### Conseiller
| Route                     | Description                        |
|---------------------------|------------------------------------|
| `/conseiller`             | Mes appels + ajouter résultat      |
| `/conseiller/stats`       | Mes statistiques personnelles      |
| `/conseiller/whatsapp`    | Mes conversations WhatsApp         |

### Superviseur
| Route                      | Description                        |
|----------------------------|------------------------------------|
| `/superviseur`             | Vue d'ensemble équipe              |
| `/superviseur/appels`      | Tous les appels de l'équipe        |
| `/superviseur/whatsapp`    | Chats WhatsApp de l'équipe         |
| `/superviseur/whatsapp/dispatching` | Dispatching WhatsApp de l'équipe |
| `/superviseur/equipe`      | Gérer les conseillers (CRUD)       |
| `/superviseur/activite`    | Dernières connexions de l'équipe   |

### Admin
| Route                        | Description                           |
|------------------------------|---------------------------------------|
| `/admin`                     | Vue globale + KPIs                    |
| `/admin/appels`              | Tous les appels (filtres + manuels)   |
| `/admin/appels/nouveau`      | Créer un appel manuellement           |
| `/admin/classement`          | Classement conseillers                |
| `/admin/utilisateurs`        | Vue d'ensemble utilisateurs           |
| `/admin/conseillers`         | CRUD conseillers                      |
| `/admin/superviseurs`        | CRUD superviseurs                     |
| `/admin/activite`            | Activité et connexions de tous        |
| `/admin/resultats`           | Configurer les options de résultat    |
| `/admin/keyyo`               | Configuration VoIP Keyyo              |
| `/admin/whatsapp`            | Tous les chats WhatsApp               |
| `/admin/whatsapp/config`     | Numéros WhatsApp, bascule, webhook    |
| `/admin/whatsapp/dispatching` | Dispatching WhatsApp (général + par conseiller) |
| `/admin/historique-acces`    | Qui voit l'historique des appels (ALM, CPA ou les deux) + journal |

### Historique des appels (responsables)
| Route          | Description |
|----------------|-------------|
| `/historique`  | Tous les mois d'appels en base, en lecture seule, filtres + export CSV. Réservé aux comptes à qui un administrateur a donné l'accès (et aux administrateurs). Périmètre ALM / CPA appliqué côté serveur ; chaque consultation et chaque export est journalisé. Tables `history_access` et `history_access_log` (`prisma/sql/013-history-access.sql`, créées automatiquement à la première utilisation). |

---

## Simuler un appel entrant (dev)

```bash
# Appel répondu aléatoire
curl -X POST http://localhost:3000/api/calls/mock \
  -H "Content-Type: application/json" -d '{}'

# Appel manqué
curl -X POST http://localhost:3000/api/calls/mock \
  -H "Content-Type: application/json" -d '{"isMissed": true}'
```

---

## Réinitialiser les données

```bash
npm run db:seed
```

## Explorer la base

```bash
npm run db:studio
# Ouvre Prisma Studio sur http://localhost:5555
```

---

## Commandes

```bash
npm run dev          # Serveur dev
npm run build        # Build production
npm run start        # Servir le build production
npm run lint         # ESLint (config next/core-web-vitals)
npm run typecheck    # tsc --noEmit
npm run db:push      # Appliquer le schéma (sans migration)
npm run db:migrate   # Créer/appliquer une migration (dev)
npm run db:deploy    # Appliquer les migrations (production)
npm run db:seed      # Insérer données de test
npm run db:studio    # Interface visuelle Prisma
```

---

## Modèles de données

| Modèle            | Description                                    |
|-------------------|------------------------------------------------|
| `User`            | Conseillers, superviseurs, admins              |
| `Team`            | Équipes avec lien superviseur                  |
| `PhoneLine`       | Lignes téléphoniques                           |
| `Call`            | Appels (importés ou manuels)                   |
| `CallResult`      | Résultats qualifiés des appels                 |
| `CallResultOption`| Options configurables de résultat              |
| `ImportBatch`     | Lots d'import de fichiers d'appels              |
| `LoginLog`        | Historique des connexions                      |
| `KeyyoConfig`     | Configuration VoIP Keyyo                       |

Les champs d'identité sont nommés `nom`, `prenom` et `phoneNumber` — à
l'identique dans le schéma Prisma, dans les réponses de l'API et dans les
composants (`UsersTable`, `UserFormModal`), sans couche de mapping.

---

## API

Toutes les routes suivent la convention App Router (`src/app/api/<route>/route.ts`)
et partagent les helpers de `src/lib/api.ts` :

- chaque handler est encapsulé dans un `try/catch` et renvoie un JSON
  `{ "error": "…" }` avec le bon statut — jamais une exception non gérée
  (qui se traduirait par un 502 côté Vercel) ;
- `requireUser()` / `requireRole()` produisent des 401/403 cohérents ;
- les erreurs Prisma connues sont traduites (`P2002` → 409, `P2025` → 404,
  échec d'initialisation → 503), les autres sont journalisées côté serveur et
  renvoyées en 500 générique.

| Route                            | Méthodes           | Accès                        |
|----------------------------------|--------------------|------------------------------|
| `/api/auth/[...nextauth]`        | GET, POST          | public                       |
| `/api/users`                     | GET, POST          | admin, superviseur           |
| `/api/users/[id]`                | GET, PUT, DELETE   | admin, superviseur           |
| `/api/profile`                   | GET, PUT           | authentifié (soi-même)       |
| `/api/teams`                     | GET                | admin, superviseur           |
| `/api/activity`                  | GET                | admin, superviseur           |
| `/api/analytics`                 | GET                | authentifié (selon rôle)     |
| `/api/calls`                     | GET                | authentifié (selon rôle)     |
| `/api/calls/[id]`                | GET, PUT, DELETE   | admin                        |
| `/api/calls/[id]/result`         | POST               | authentifié (selon rôle)     |
| `/api/calls/manual`              | POST               | admin                        |
| `/api/calls/import`              | POST               | admin                        |
| `/api/calls/mock`                | POST               | admin, hors production       |
| `/api/phone-lines`               | GET                | authentifié                  |
| `/api/call-result-options`       | GET, POST          | GET authentifié · POST admin |
| `/api/call-result-options/[id]`  | PUT, DELETE        | admin                        |
| `/api/calls/export`              | GET                | authentifié (selon rôle)     |
| `/api/config/keyyo`              | GET, PUT, POST     | admin                        |

### Visibilité des appels par rôle

Trois règles s'appliquent **côté serveur**, dans le `where` de chaque requête —
elles ne peuvent pas être contournées par un paramètre d'URL forgé.

**Profondeur d'historique** (`src/lib/retention.ts`) : un conseiller voit les
appels des **3 derniers jours**, un coach de **tout le mois en cours** (au moins les
5 derniers jours : le 3 du mois, la fenêtre remonte au 28 du mois précédent), un
administrateur tout l'historique.

**Période par défaut du coach** : « Ce mois » partout (tableau de bord, « Tous les appels »,
« Mes appels », fiche d'un conseiller), sans bouton « Tout ». Côté API, `/api/analytics`,
`/api/calls` et l'export appliquent le mois en cours à un coach qui ne précise ni
`period` ni dates (`defaultPeriodFor` dans `src/lib/dates.ts`) ; une période ou des dates
explicites l'emportent toujours. La borne est le début du jour J−N, pas
« maintenant moins N×24 h », pour que la fenêtre ne glisse pas en cours de
journée. Un `?dateFrom=` plus ancien réduit la fenêtre, il ne l'élargit jamais.

**Numéro appelant** : affiché **en entier** pour tous les rôles (administrateur,
coach, conseiller), dans les tableaux, les modales et l'export Excel, pour pouvoir
rappeler le client directement. Il n'y a plus aucun masquage (`src/lib/mask.ts`
supprimé). La visibilité reste bornée par le **périmètre** et la **profondeur
d'historique** ci-dessus : un conseiller ne voit que ses propres appels.

**Périmètre** (`src/lib/scope.ts`) : un conseiller ne voit que ses appels, un
coach ceux de ses rattachés directs (`superviseurId`) plus les siens.

### Regroupement des doublons

`GET /api/calls?group=1` renvoie une ligne par numéro appelant (normalisé, donc
`+33687814485`, `0687814485` et `33687814485` sont le même prospect) au lieu
d'une ligne par appel. Champs ajoutés : `attemptCount`, `groupedCallIds`,
`firstAttemptAt`, `lastAttemptAt`, `firstContactBy` et `alreadyContacted`.

La ligne affichée est l'appel **le plus long** du groupe, le plus récent
départageant une égalité exacte. Une conversation de 2:47 est celle qui a
réellement eu lieu ; un appel de 0:15 sur le même numéro est une sonnerie ou un
raccroché, et le laisser porter la ligne attribuerait le lead au conseiller que
le standard a joint en dernier. C'est donc aussi ce choix qui détermine dans
quel espace de travail le lead apparaît.

Le badge « Déjà contacté par » répond à une autre question — qui travaille déjà
ce lead — et nomme le **premier** conseiller à avoir reçu le numéro. Il est
masqué quand ce premier conseiller est celui de la ligne : se voir signaler
soi-même n'apprend rien. À horodatage identique (un standard qui fait sonner
plusieurs postes à la même minute), c'est là encore l'appel le plus long qui
compte comme premier contact, sinon le conseiller qui a laissé sonner quinze
secondes s'entendrait dire qu'il était le premier.

### Badge « Déjà contacté par »

Présent dans **les deux modes**, groupé ou non : `firstContactBy`,
`firstContactAt` et `alreadyContacted` accompagnent chaque ligne de
`/api/calls`. Il n'était auparavant calculé qu'en mode groupé, donc décocher
« Regrouper les doublons » — et toutes les fiches individuelles, qui ne
groupent jamais — perdaient l'alerte sur les écrans mêmes où un conseiller
traite un lead isolé.

La recherche ignore délibérément deux limites :

- **le périmètre du lecteur.** Un conseiller ne voit que ses propres appels ;
  l'appel antérieur d'un collègue lui est donc invisible, et c'est exactement
  la collision que le badge doit éviter ;
- **sa fenêtre d'historique.** Le badge nomme un collègue en face d'un numéro
  déjà affiché, il ne révèle aucun appel que le rôle n'a pas le droit de lire —
  et un lead décroché il y a cinq semaines est précisément le cas où il faut
  prévenir.

Elle est bornée non par une fenêtre de dates mais par **les numéros affichés** :
une requête sur les neuf derniers chiffres (le tronc commun de `0612345678`,
`+33612345678`, `33612345678`, `0033612345678`). Borner par date aurait fait
disparaître les numéros dont l'historique sort de la fenêtre ; interroger les
numéros en main est à la fois plus étroit et complet. Un numéro étranger
finissant pareil peut être ramené : `buildPriorContactMap` renormalise, la
ligne surnuméraire se range donc sous une autre clé et reste sans effet.

`alreadyContacted` signifie « quelqu'un d'autre que le titulaire de cette ligne
a eu ce numéro en premier ». Les tableaux affichent le badge sur ce seul
drapeau, sans le recalculer — sinon l'un d'eux finirait par en diverger.

`firstContactBy` est cherché **hors périmètre** du lecteur : c'est tout l'intérêt
du badge « Déjà contacté par », puisqu'un conseiller ne voit que ses propres
appels et ignorerait donc qu'un collègue travaille déjà ce numéro. La recherche
reste bornée à la fenêtre d'historique du rôle.

Sans `group=1` la réponse est inchangée (une ligne par appel) — l'export Excel
l'utilise, pour conserver chaque tentative.

### Filtres partagés

`/api/calls` et `/api/calls/export` construisent leur `where` avec les mêmes
helpers, dans le même ordre : le classeur ne peut pas diverger de l'écran.
Paramètres communs : `entity` (CPA/ALM), `lineType` (alias `pole`, `subTeam`),
`teamId`, `lineId`, `statut`, `coachId`, `userId` (alias `conseillerId`), et
`period` ou `dateFrom`/`dateTo` (alias `startDate`/`endDate`).

### Barre de périmètre : entité, ligne, coach

`ScopeFilter` porte les trois menus — entité, ligne/pôle et « Tous les
coaches » — et `withScope` est le seul endroit qui les traduit en paramètres
d'URL. Un seul composant pour `/admin`, `/admin/appels` et
`/admin/classement` : les menus ne peuvent pas diverger d'une page à l'autre,
et le tableau, les statistiques et l'export Excel lisent les mêmes paramètres.

La liste des coachs vient de `/api/users?role=SUPERVISEUR`. `useCoaches` et
`coachName` sont exportés pour qu'une page puisse nommer le coach choisi —
dans le sous-titre des statistiques, par exemple — sans redéfinir ce qu'est la
liste.

`coachId` ne se comporte pas tout à fait de la même façon des deux côtés, et
c'est voulu :

- `/api/analytics` sélectionne les **conseillers rattachés** au coach
  (`superviseurId`). Comme pour l'entité, le filtre porte sur les personnes,
  donc les cartes restent égales à la somme des lignes en dessous ;
- `/api/calls` et l'export retiennent tout l'espace de travail du coach — ses
  propres appels, ceux qu'il a transférés et ceux de ses conseillers — car
  c'est ce qu'on attend d'une liste d'appels filtrée sur un coach.

Un coach qui consulte son propre tableau de bord est déjà limité à ses
rattachés ; le paramètre ne lui sert donc que sur lui-même, un administrateur
pouvant pivoter sur n'importe qui. Un identifiant inconnu est ignoré plutôt que
refusé — une URL mise en favori avec un coach supprimé ne doit pas casser la
page — et `applied.coachId` indique ce qui a réellement été appliqué.

### Entité d'un appel : l'équipe du conseiller

L'entité (CPA / ALM) et le pôle (Auto / Santé) d'un appel sont ceux du
**conseiller qui l'a pris**, jamais du numéro standard sur lequel il est
arrivé. Les deux entités répondent sur des numéros standard partagés : filtrer
sur la ligne classait le travail d'un conseiller CPA sous ALM dès que l'appel
entrait par une ligne ALM.

Concrètement, `callEntityWhere` interroge `assignedUser.team`, pas
`calls.teamId` ni `phone_lines.teamId`. Trois conséquences utiles :

- `/admin/entites/CPA` montre tout le travail des conseillers CPA, quelle que
  soit la ligne utilisée — et rien d'autre ;
- corriger l'équipe d'un conseiller reclasse tout son historique d'un coup,
  sans toucher une seule ligne d'appel ;
- un appel sans conseiller assigné n'appartient à aucune entité, ce qui est la
  réponse honnête : personne ne l'a traité.

À l'import, l'appel hérite de l'équipe du conseiller identifié par son numéro
(`Numéro appelé`). `Numéro appelant` ne sert plus qu'à retrouver la ligne
affichée dans la colonne « Ligne ». Un conseiller sans équipe est signalé dans
l'aperçu d'import : ses appels s'importent mais n'apparaîtront dans aucun
espace d'entité.

### Prospects et doublons

La première carte des tableaux de bord compte les **numéros appelants
distincts**, pas les lignes d'appel : un prospect qui rappelle trois fois est
un lead, pas trois. Les tentatives répétées ont leur propre carte
« Doublons », et le volume brut reste en sous-titre, donc les trois chiffres se
recoupent à l'écran (300 prospects + 71 doublons = 371 appels).

`/api/analytics` renvoie `totalProspects` et `totalDoublons` à côté de
`totalAppels` (inchangé, toujours le nombre d'appels), et chaque ligne du
classement porte `prospects` / `doublons`. La carte s'appelle « Total
prospects » plutôt que « Total appels » parce qu'elle ne compte plus des
appels ; `totalAppels` reste donc exact pour le taux de conversion.

Deux points de méthode :

- l'unicité porte sur le numéro **normalisé** (`normalizePhone`), comme le
  regroupement : `+33687814485`, `0687814485` et `33687814485` sont un seul
  prospect, là où un `COUNT(DISTINCT caller_number)` SQL en compterait trois ;
- `totalProspects` est calculé sur l'**ensemble** du périmètre filtré, pas en
  additionnant les prospects de chaque conseiller : un prospect ayant joint
  deux conseillers serait sinon compté deux fois. Les autres totaux restent la
  somme des lignes du classement.

Invariant vérifié : `totalProspects` est exactement le nombre de lignes que
`/api/calls?group=1` renvoie pour les mêmes filtres — la carte et le tableau ne
peuvent pas se contredire. Un appelant sans numéro compte pour un prospect à lui seul,
des deux côtés : deux appelants anonymes ne sont pas une même personne.

### Envoi des appels vers AZZUR (CRM)

**Les appels sont enregistrés en local uniquement** : ni la création, ni l'import Excel, ni la saisie
manuelle n'envoient quoi que ce soit à AZZUR par défaut (l'interrupteur « Envois automatiques »,
désactivé, est le seul réglage qui rétablirait un envoi à l'enregistrement d'un appel). Les envois se font à la demande,
depuis `/admin/azzur`, après vérification. Code : `src/lib/azzur*.ts`.

**Organisation des CRM** (exemple réel) : la **Santé** va dans **AZZUR**, l'**Auto** dans **ProAssur**, chaque CRM
ayant un lien **ALM** et un lien **CPA**. Les quatre liens de `/admin/azzur` correspondent donc à
SANTÉ ALM / SANTÉ CPA (liens AZZUR MER) et AUTO ALM / AUTO CPA (scripts ProAssur), et chaque appel part
uniquement vers le lien de l'équipe (ALM/CPA) et du produit (Auto/Santé) de son conseiller.

**Envoi automatique après import** : avec « Envois automatiques » activé, la page d'import envoie
d'elle-même le fichier qui vient d'être importé (mêmes règles que la vérification : un numéro = une
fiche, au premier conseiller qui l'a reçu ; seuls les liens configurés envoient), par lots, avec la
progression et le bilan par lien (garder la page ouverte pendant l'envoi). Désactivé : le lien
« Vérifier la répartition et envoyer » mène à la vérification manuelle.

**Le bon conseiller dans le CRM** : les noms ne sont jamais modifiés. ProAssur reçoit le nom tel qu'il
est dans Assurpilot (`$conseiller`). **AZZUR ne range pas une fiche par nom** mais par son propre
numéro d'utilisateur (`id_user`) : la carte « Conseillers dans les CRM » de `/admin/azzur` liste les
conseillers (équipe, lien) et permet de saisir une fois l'id AZZUR de chacun (stocké dans
`azzur_routes`, clés `user:<id>`) — c'est la colonne **Id** d'Administration › Utilisateurs dans
AZZUR. Un conseiller sans équipe ALM/CPA Auto/Santé est signalé : ses appels ne peuvent aller dans
aucun CRM.

`id_user` est **toujours** envoyé dans l'URL GET de chaque fiche Santé
(`…&ws=mer&id_prov=…&cle_ws=…&tel=…&id_user=147`), dans cet ordre (`resolveAzzurUserId`, `src/lib/azzur.ts`) :

1. l'Id AZZUR du **conseiller qui a pris l'appel** (premier conseiller du numéro, cf. la vérification),
   **seulement si son équipe est dans le même espace (ALM / CPA) que le lien** : ALM et CPA numérotent
   leurs utilisateurs séparément (47 = Frédéric BAUMANN chez ALM, Adam PEREZ chez CPA), un Id n'est
   donc jamais envoyé dans l'autre espace, et un conseiller sans équipe ALM/CPA n'est pas attribué ;
2. sinon l'**id_user par défaut de l'espace** de destination (SANTÉ ALM, SANTÉ CPA), saisi dans
   « id_user par défaut, par espace AZZUR » (clés `setting:defaultUserId:<lien>`) ;
3. sinon **`id_user=0`** : fiche attribuée à personne (valeur documentée par AZZUR pour « aucun
   utilisateur »).

Ne **jamais** omettre `id_user` : sans lui, AZZUR range la fiche chez l'utilisateur par défaut de son
back-office, un conseiller précis (Manuel MORA sur l'espace CPA), qui recevait alors toutes les fiches
non attribuées. `AZZUR_MER_ID_USER` n'est plus pris en compte que s'il vaut `0` : un même numéro ne
peut pas être juste dans les deux espaces.

Le tableau affiche, pour chaque conseiller, l'`id_user` qui partira et sa provenance.

**Journal des envois** (`azzur_sends`, créée automatiquement, nouvelle table) : chaque fiche envoyée
est journalisée avec le numéro, le lien, le conseiller, l'`id_user` mis dans la requête (et pourquoi)
et la réponse d'AZZUR : l'id de la fiche créée, ou `DOUBLON:<id>` = AZZUR avait **déjà** une fiche pour
ce numéro. Dans ce cas AZZUR crée une fiche « Doublon Fiche » et l'attribue **selon ses propres règles
de dédoublonnage** (Administration › Provenances › Dédoublonnage), quel que soit l'`id_user` envoyé :
c'est ce qui a placé chez Manuel MORA (CPA) et Jason FONTENEAU (ALM) des fiches envoyées pour d'autres
conseillers le 28/10. Un numéro déjà envoyé sur un lien (« Fiche créée » ou « DOUBLON ») dans les
`AZZUR_MER_DEDUPE_DAYS` jours n'est **plus renvoyé** (import, renvoi manuel ou saisie). Visible sur
`/admin/azzur`, carte « Journal des envois » (filtre « Doublons seulement ») et `GET /api/admin/azzur/sends`.

**Identité fictive propre à chaque appelant (29/10).** Le journal a montré que le format n'y était pour rien : en
« Appel Assurpilot » comme en « APE », des appelants différents recevaient `DOUBLON:172797`. Ce qu'ils avaient en
commun : `date_naissance=1900-01-01` et `cp=00000`. Depuis, `date_naissance` (`{date_fictive}`) et `cp`
(`{cp_fictif}`) sont **dérivés du numéro de l'appelant** : une date en 1900 et un code postal `00xxx` (aucun code
postal français ne commence par 00), toujours les mêmes pour un même numéro (un vrai rappel reste un doublon),
différents d'un appelant à l'autre (≈ 365 000 combinaisons). Le commentaire de la fiche précise « date de
naissance et CP fictifs ». Si `AZZUR_MER_DEFAULTS` est défini dans Vercel avec `date_naissance` ou
`code_postal`, il prend le dessus : le retirer.

**Nom de la fiche et faux doublons.** La documentation MER n'a **aucun paramètre** pour forcer ou
désactiver le dédoublonnage d'AZZUR (paramètres généraux : `ws`, `id_prov`, `cle_ws`, `retour_ws*`,
`id_user`, `id_agence`, `type`, `id_etat`) : il se règle dans AZZUR (Administration › Provenances › AE ›
Dédoublonnage). Constat du 28/10 (journal) : en « APE » + numéro, **trois numéros différents**
(0618830314, 0687969631, 0678178404) envoyés avec les bons `id_user` (31, 29, 47) ont reçu la même
réponse `DOUBLON:172797` : AZZUR compare l'identité de la fiche (nom, prénom réduit à des chiffres,
date de naissance de remplacement), pas le numéro, et attribue le doublon à un autre utilisateur.
Le format se choisit sur `/admin/azzur` (« Nom de la fiche AZZUR », effet immédiat,
`setting:ficheFormat`) : « Appel Assurpilot / reçu par <conseiller> » (par défaut) ou « APE / <numéro> »,
à n'activer qu'une fois le dédoublonnage de la provenance AE réglé sur le téléphone. Le journal signale
chaque **faux doublon** (même fiche AZZUR donnée pour plusieurs numéros).

**Importer les Id depuis AZZUR** : dans AZZUR, Administration › Utilisateurs, sélectionner les lignes
du tableau, copier, coller dans « Importer les Id depuis la liste des utilisateurs AZZUR », un espace
à la fois. Chaque utilisateur AZZUR est rapproché d'un conseiller d'abord par **téléphone (Tél /
Mobile) avec un nom concordant** (le prénom suffit : « Maxime CPA » ↔ BAUMANN Maxime ; le nom lu dans
l'email compte aussi : `lorenzo.aguilar@…`), puis par **email**, puis par **nom et prénom** (accents,
casse et ordre ignorés). Le **téléphone seul ne suffit pas** : les lignes changent de titulaire et AZZUR
garde l'ancien numéro (la ligne de Nael Giro est celle de DUQUENNE dans AZZUR) ; une ligne identique
avec un nom différent est montrée « À vérifier », jamais cochée. Ne sont pré-cochés que
les rapprochements sûrs, sans Id déjà enregistré ; rien n'est écrit avant « Enregistrer la sélection ».

**ProAssur (Auto) : couple ID_US / ID_EQ par conseiller.** ProAssur est le CRM du service **Auto** (ALM, CPA) ;
la Santé (AZZUR) n'est pas concernée. Chaque conseiller Auto a, comme dans l'export utilisateurs de ProAssur,
son **ID_US** et l'**ID_EQ** de **son équipe ProAssur**, plus fine que l'équipe Assurpilot (« Équipe auto ALM »
regroupe les équipes ProAssur 64 Eq.Sonia, 70 Eq.Sabrina, 72 Kenitra…). Un ID_EQ peut aussi être mis sur une
équipe Auto : il ne sert qu'aux conseillers qui n'ont pas le leur. Les deux partent dans les liens ProAssur par
**`$id_us`** et **`$id_eq`**. Liens en service : `…/A15.php` (ALM) et `…/A18.php` (CPA) `?NomTxt=$conseiller_nom&PrenomTxt=$conseiller_prenom&TelGsmTxt=$telephone&ID_EQ=$id_eq&ID_US=$id_us` (30/10) — Nom et prénom du conseiller qui a pris l'appel, téléphone de l'appelant, ID_EQ / ID_US du conseiller, rien d'autre
(liens AUTO_ALM et AUTO_CPA). Saisie : page **`/admin/proassur`** (colonnes ID_US et ID_EQ, nom de l'équipe
ProAssur affiché, ajout d'équipe Auto, changement d'équipe, « + Nouveau conseiller Auto ») et fiche du
conseiller (équipe Auto). Stockés dans `azzur_routes` (`crm:idus:<conseiller>`, `crm:idequ:<conseiller>`,
`crm:ideq:<équipe>`, `crm:eqname:<ID_EQ>`), aucune table modifiée. API : `GET/POST/PUT /api/admin/proassur/ids`.

**Interrupteurs sur `/admin/azzur`** (effet immédiat, sans redéploiement, enregistrés dans la table
`azzur_routes`, donc `prisma/sql/009-azzur-routes.sql` requis) :
- **Envois automatiques** — badge vert « Activés » / gris « Désactivés ». Activé, chaque import Excel est
  envoyé automatiquement (voir ci-dessus) et un appel saisi à la main l'est dès son enregistrement
  (si le lien de sa catégorie est configuré ; une confirmation est demandée à l'activation).
- **Envoi AZZUR (interrupteur général)** — remplace `AZZUR_WEBHOOK_ENABLED` à chaud : éteint, plus
  rien n'est envoyé, même depuis la vérification (l'analyse reste possible).

**Table absente ou de mauvaise forme ?** Si la page signale que la table `azzur_routes` n'existe pas, ou
qu'elle existe « sans la forme attendue » (par ex. créée par un autre outil avec une colonne `id`
obligatoire, ce qui fait échouer chaque enregistrement), le bouton **« Créer / réparer la table »** la
crée ou la répare depuis l'application : une table de mauvaise forme est **renommée**
`azzur_routes_old_<date>` (rien n'est supprimé), la bonne est créée et les liens qu'elle contenait sont
recopiés. Même instruction que `prisma/sql/009-azzur-routes.sql`, ré-exécutable sans effet.

Tant qu'un interrupteur n'a pas été utilisé, la variable d'environnement (`AZZUR_WEBHOOK_ENABLED`,
`AZZUR_AUTO_PUSH`) s'applique ; ensuite la valeur de la page l'emporte. Les enregistrements
(liens, interrupteurs) affichent une notification de succès ; si la table est absente, le bandeau
reste et chaque bouton explique qu'il faut exécuter le fichier 009.

**Aucun lien par défaut.** Les quatre liens — AUTO ALM, SANTÉ ALM, AUTO CPA, SANTÉ CPA — se
configurent chacun sur `/admin/azzur` (URL MER complète). Une catégorie sans lien **n'envoie rien,
nulle part** : ses appels restent en base et apparaissent dans la vérification avec « Lien non
configuré », bouton d'envoi désactivé ; « Confirmer et envoyer tout » ne concerne que les
catégories configurées. `AZZUR_MER_URL` n'est plus une destination : c'est au plus une URL de
référence pour lire la documentation. Un lien doit pointer vers un serveur autorisé
(`AZZUR_MER_ALLOWED_HOSTS`, par défaut gestfiches.com) ; un `id_prov` seul n'est plus accepté.

Variables (toutes facultatives) : `AZZUR_WEBHOOK_ENABLED` (interrupteur d'envoi ; l'analyse marche sans),
`AZZUR_AUTO_PUSH` (désactivé), `AZZUR_MER_ALLOWED_HOSTS`, `AZZUR_MER_URL` (référence pour la
documentation), `AZZUR_MER_URL_<LIEN>` (secours par variable, si `/admin/azzur` n'en a pas),
`AZZUR_MER_METHOD`, `AZZUR_MER_RETOUR_WS`, `AZZUR_MER_FIELDS`, `AZZUR_MER_DEFAULTS`,
`AZZUR_MER_USER_MAP`, `AZZUR_MER_ID_USER`, `AZZUR_MER_DEDUPE_DAYS`, `AZZUR_MER_TIMEOUT_MS`,
`AZZUR_MER_ONLY_ANSWERED` (voir `.env.example`).

Requête **GET** conforme à la documentation du MER d'AZZUR (v1.9.6.64, « Liste des
variables GET »), paramètres encodés par `URLSearchParams` :

| Paramètre AZZUR | Valeur envoyée |
|---|---|
| `ws`, `id_prov`, `cle_ws` | `mer`, l'`id_prov` et la clé **du lien de la catégorie** (`id_prov` **est** la provenance) |
| `tel` **et** `port` | le même numéro complet, forme `06…` (un appel ne dit pas fixe ou mobile) |
| `nom`, `prenom` (obligatoire / non) | `APE`, et le **numéro de l'appelant** en prénom (réglable sur `/admin/azzur` : « Appel Assurpilot / reçu par <conseiller> ») — modèles `{telephone}`, `{conseiller}`, `{ligne}`, `{date}` |
| `date_naissance` (obligatoire, aaaa-mm-jj) | `1900-01-01` |
| `cp` (obligatoire, 5 chiffres) | `00000` |
| `commentaire` (255 car.) | « Appel entrant - Ligne santé CPA du … (Assurpilot) : coordonnées à compléter » |
| `date_cotation` (aaaa-mm-jj hh:mm:ss) | date et heure de l'appel, heure de Paris |
| `num_devis_initial` (24 car.) | identifiant de l'appel côté Assurpilot |
| `id_user` | identifiant **AZZUR** du conseiller, voir ci-dessous (sinon absent) |

**Conseiller** : AZZUR attend *son* identifiant d'utilisateur, que nous n'avons pas.
`AZZUR_MER_USER_MAP` (JSON e-mail du conseiller → `id_user` AZZUR) range la fiche dans son
espace ; les Id saisis ou importés sur `/admin/azzur` priment, puis l'id_user par défaut de
l'espace, sinon `id_user=0` (personne) — jamais l'utilisateur par défaut d'AZZUR (ordre complet ci-dessus). `provenance`, `conseiller` et
`conseiller_nom` ne sont **pas** des variables AZZUR : désactivés par défaut.

**Données imposées par AZZUR** : `nom`, `date_naissance` et `cp` sont obligatoires (et
`mail`, `tel` ou `port`), alors qu'un appel n'en contient aucune ; des **valeurs de
remplacement** volontairement évidentes sont donc envoyées (`AZZUR_MER_DEFAULTS`). Ces fiches
sont à **compléter par le conseiller** dans AZZUR (le commentaire le dit) : aucun devis ne
doit être fait sur 1900 / 00000. Une valeur vide dans `AZZUR_MER_DEFAULTS` n'envoie pas le
champ. Les fiches AZZUR de ce service sont de type Santé (seul type documenté).

**Vérification avant envoi (import Excel → AZZUR)** : l'import **n'envoie plus rien** à AZZUR.
Son résultat propose « Vérifier la répartition et envoyer vers AZZUR », qui ouvre
`/admin/azzur?source=batch:<id>`. Sur cette page, on choisit les appels (un import récent ou
les appels du jour) puis **Analyser** (`src/lib/azzurReview.ts`, rien n'est envoyé) :

- **Un numéro = une fiche**, attribuée au **premier conseiller** qui l'a reçu (premier appel ;
  à égalité exacte de minute, l'appel le plus long) — dans le fichier **ou** dans l'historique des
  `AZZUR_MER_DEDUPE_DAYS` jours (7) avant. `+33 6…` et `06…` sont le même numéro. Ses autres appels
  sont des **doublons ignorés**, comptés à part. L'import en base, lui, ne change pas.
- Si le premier appel est **antérieur au fichier** (déjà reçu), les appels du fichier sont
  « déjà reçus » et ne sont pas envoyés ; la case « Inclure les numéros déjà reçus avant » les
  envoie une seule fois, au conseiller de ce premier appel.
- Tableau par lien — AUTO ALM, SANTÉ ALM, AUTO CPA, SANTÉ CPA (+ une ligne « équipe non
  identifiée » si besoin) : destination, **appels**, **fiches à envoyer**, **doublons ignorés**,
  **déjà reçus**, conseillers ; « Détails » donne le détail par conseiller, un exemple de fiche et la
  liste des numéros.
- **Envoi manuel** : « Envoyer vers AZZUR » par lien, ou « Confirmer et envoyer tout » (avec
  confirmation). Le serveur **recalcule** la liste à chaque envoi (le navigateur n'envoie jamais de
  liste), par lots de 50 avec barre de progression ; « tout » saute les liens déjà envoyés.
  Chaque fiche porte l'id de son premier appel (`num_devis_initial`) : renvoyée, AZZUR répond
  doublon. Un envoi confirmé ignore la limite d'âge de l'envoi automatique.
**Deux formes de lien** (`/admin/azzur`) :
- **AZZUR MER** (gestfiches.com) : l'URL complète avec `id_prov` et `cle_ws` ; les paramètres MER
  décrits plus bas sont ajoutés.
- **Script fournisseur** (ProAssur, ALM…) : l'URL du script avec des **variables** dans ses paramètres,
  remplacées pour chaque fiche et envoyées en **GET** — et rien d'autre. Exemple CPA :
  `https://gestion-proassur.fr/leads_cpa/FournisseurA8003/A4.php?TelGsmTxt=$telephone&Conseiller=$conseiller`.
  Variables : `$telephone` (obligatoire, numéro complet `06…`), `$conseiller` (prénom nom du
  conseiller), `$conseiller_email`, `$date`, `$ligne`, `$commentaire`, `$nom`, `$prenom`, `$id`. Le nom
  du paramètre (`Conseiller` ci-dessus) est celui qu'attend le script : à adapter si ProAssur en
  utilise un autre. Réponse : HTTP 2xx = envoyé (le texte renvoyé est affiché) ; « erreur… » dans la
  réponse = échec ; « doublon » = déjà présent. La lecture de documentation ne s'applique qu'aux
  liens MER (ouvrir un script fournisseur sans données pourrait créer une fiche vide).
- Serveurs autorisés par défaut : gestfiches.com, gestion-proassur.fr, gestion-alm.com
  (`AZZUR_MER_ALLOWED_HOSTS` pour changer la liste).

**Choix du lien** (`src/lib/azzurRouting.ts`) : chaque fiche part vers le lien de l'**équipe et du produit
de son conseiller**, lus dans le nom de son équipe (« Équipe auto CPA »), à défaut dans le libellé de
la ligne d'arrivée. Équipe non identifiable = aucun lien, donc rien n'est envoyé. Les liens sont dans la
table `azzur_routes` (`prisma/sql/009-azzur-routes.sql`, à exécuter une fois). La clé n'est jamais
renvoyée au navigateur ni écrite dans les logs. Les paramètres standard (`ws=mer`, `id_prov`, `cle_ws`,
`nom`, `prenom`, `cp`, `date_naissance`, `tel`, `port`, `commentaire`…) sont identiques sur les quatre.

**Configuration et diagnostic** : page admin `/admin/azzur` (menu Configuration › Intégration
AZZUR) — état de la configuration, liens par équipe, « Lire la documentation » du MER, puis la
vérification avant envoi décrite plus haut. Aucun envoi n'est fait sans clic. Commencer par un lien avec peu de fiches pour contrôler le résultat dans AZZUR. Rien
ne garde la trace des envois passés : renvoyer une sélection déjà envoyée repasse par AZZUR, qui
répond « doublon » grâce à `num_devis_initial`.

Limite connue : pas de file persistante, un appel dont les 3 tentatives échouent
n'est pas renvoyé automatiquement (il est dans les logs).

### Rapprocher les chiffres de Keyyo

Keyyo et la « Vue globale » ne comptent pas la même chose :
- Keyyo (statistiques d'un numéro, onglet « Sortants » du standard) compte **chaque renvoi du
  standard vers une ligne de conseiller**, quelle que soit l'équipe du conseiller ;
- la « Vue globale » filtrée Équipe ALM + Auto compte les appels des **conseillers (et coachs) de
  l'équipe « Équipe auto ALM »**, quelle que soit la ligne d'arrivée.

L'aperçu d'import (« Analyser le fichier ») affiche un **Rapprochement avec Keyyo** pour le CSV exporté
de Keyyo : lignes du fichier = déjà dans AssurPilot + à importer + en double dans le fichier +
rejetées (motif exact : numéro appelé inconnu — avec la liste des numéros —, numéro client absent,
date illisible), puis la répartition **par équipe du conseiller** (= Vue globale) et **par ligne
standard** (= Keyyo). Une ligne rejetée n'est jamais enregistrée : il faut ajouter la ligne au
conseiller (Utilisateurs) ou le réactiver, puis réimporter (les lignes déjà présentes sont ignorées).

Correction : les appels arrivés sur la **ligne d'un coach** (l'import les lui attribue) étaient
enregistrés et visibles dans « Tous les appels » mais **exclus de la Vue globale, des Statistiques
détaillées et du Classement** (seuls les utilisateurs de rôle CONSEILLER étaient comptés). Ils sont
désormais comptés ; un coach n'apparaît au classement que s'il a reçu des appels, et la carte
« Conseillers » ne compte que les conseillers. Le filtre « coach » des statistiques inclut, comme celui
de la liste d'appels, les appels de la ligne du coach.

**Heures affichées** : l'import enregistre l'heure Keyyo telle quelle (heure de Paris, sans fuseau).
Les filtres par date sont donc justes, mais l'affichage dans le navigateur est décalé de +1 h (hiver)
/ +2 h (été) par rapport à Keyyo. Correction à prévoir séparément (elle demande de convertir les
appels déjà enregistrés).

### Statistiques des lignes (`/admin/statistiques-lignes`)

Réconciliation des lignes standard **CPA / ALM** avec les conseillers qui ont
décroché, pour une période choisie (Aujourd'hui, 7 jours, Ce mois, Personnalisé).
Administrateur uniquement ; règles de calcul dans `src/lib/lineStats.ts`, données
par `GET /api/admin/stats-lignes`.

| Carte                          | Appels répondus qui sont arrivés sur… | …et décrochés par un conseiller |
|--------------------------------|---------------------------------------|---------------------------------|
| Standard CPA → Conseiller ALM  | la ligne CPA                          | équipe ALM                      |
| Standard ALM → Conseiller ALM  | la ligne ALM                          | équipe ALM                      |
| Standard CPA → Conseiller CPA  | la ligne CPA                          | équipe CPA                      |
| Standard ALM → Conseiller CPA  | la ligne ALM                          | équipe CPA                      |

- **Ligne source** : entité de la ligne d'arrivée (équipe de la ligne, à défaut son
  libellé, à défaut l'équipe de l'appel). **Conseiller** : entité de l'équipe du
  conseiller qui a décroché, pas de la ligne (cf. `src/lib/entity.ts`).
- Seuls les appels **répondus** par un conseiller dont l'équipe est ALM ou CPA
  comptent. Le reste (manqués, sans conseiller, équipe ni ALM ni CPA, ligne
  inconnue) est listé sous les totaux, pour que les chiffres se réconcilient.
- **Doublons** = appels bruts − appelants uniques, **par catégorie** : un même
  numéro (`+33 6…` et `06…` sont identiques) qui rappelle dans la même catégorie
  sur la période. Un numéro vide n'est jamais fusionné avec un autre.
- **Branche / Produit** (`?produit=tous|sante|auto`, alias `branche`) : Santé ou Auto,
  lu sur la **ligne** d'arrivée (son équipe, à défaut son libellé « Ligne santé CPA »,
  à défaut l'équipe de l'appel) et, seulement si la ligne n'en nomme aucun, sur
  l'équipe du conseiller. La ligne prime : un conseiller de l'équipe santé qui
  décroche sur la ligne auto compte en Auto. Les accents et la casse sont ignorés.
  Un appel dont le produit est indéterminé est exclu dès qu'un produit est choisi.
- **Brut / Net** : brut liste chaque appel ; net une ligne par appelant et par
  catégorie (le plus long appel, avec le nombre de tentatives). Cliquer une carte
  restreint le tableau à cette catégorie. Les filtres Ligne source et Équipe
  conseiller s'appliquent avant le calcul, donc cartes et tableau décrivent les
  mêmes appels.
- Numéros affichés **en entier**. Au plus 50 000 appels analysés et 500 lignes de
  tableau par requête (un bandeau le signale) ; les cartes utilisent tous les
  appels analysés. Vérifié contre un calcul SQL indépendant (mêmes totaux).

### Section « Statistiques détaillées »

Le tableau de bord `/admin` porte un bloc d'analyse distinct des tableaux
d'appels : d'un côté « comment allons-nous », de l'autre « que dois-je traiter
ensuite » — les mélanger est ce qui rend un tableau de bord illisible.

Deux tableaux : par équipe (entité, pôle, effectif, appels, prospects, manqués,
devis, contrats, avec une ligne de total) et par conseiller (équipe, appels,
prospects, manqués, devis, contrats, taux de contrat, le nom renvoyant vers sa
fiche).

Il est alimenté par la **même** réponse `/api/analytics` que les cartes du
haut — champ `teams` — donc il suit les filtres de date, d'entité et de pôle
sans seconde requête à maintenir en phase, et ne peut pas les contredire. Un
sous-titre rappelle le périmètre couvert, pour qu'une vue filtrée ne soit pas
prise pour la plateforme entière.

`tally` y est appliqué aux appels de l'équipe **mis en commun**, et non à la
somme des chiffres de ses membres : les prospects sont des numéros distincts, et
un prospect ayant joint deux conseillers d'une même équipe est un prospect pour
cette équipe.

### Tableau de bord coach : réglages de réception

`/superviseur` est l'espace du coach (`SUPERVISEUR`) : appels reçus par son
équipe, puis un tableau « Par conseiller » (appels, prospects, manqués, devis,
contrats, taux) avec deux commandes par ligne :

- **Appels entrants** — interrupteur : le conseiller est-il éligible à recevoir
  des appels ?
- **Booster** — le conseiller est prioritaire dans la distribution.

**Accès.** Réservé au coach, côté serveur : `superviseur/layout.tsx` redirige
tout autre rôle (administrateur compris) vers son propre accueil, et les routes
`/api/coach/advisors*` répondent 403. Avant ce garde-fou, le layout parent ne
vérifiait que l'existence d'une session : un conseiller pouvait ouvrir
`/superviseur` en tapant l'URL. Un coach n'agit que sur **ses** conseillers
(rattachement direct `superviseurId`), jamais sur ceux d'un autre coach, ni sur
un coach ou un administrateur.

**Persistance.** Table `advisor_call_settings`, une ligne optionnelle par
conseiller (`isActiveForCalls`, `isBoosted`, `updatedById`). **Pas de ligne =
valeurs par défaut** (appels actifs, pas de boost) : aucun rattrapage à faire et
aucune ligne existante n'est touchée.

Ces deux réglages sont dans une table à part plutôt qu'en colonnes de `users`
volontairement : `auth.ts` et une dizaine de routes lisent `users` sans `select`
explicite, donc une colonne de plus y serait lue immédiatement — et le login
casserait pour tout le monde tant que le SQL n'aurait pas tourné sur Supabase.
Avec une table séparée, seul ce tableau de bord dépend de la migration.

**À faire sur Supabase : exécuter `prisma/sql/006-advisor-call-settings.sql`**
(additif, idempotent, aucune table existante modifiée). Tant que ce n'est pas
fait, le tableau affiche un bandeau et grise les commandes ; le reste de
l'application n'est pas affecté.

**Règles** (appliquées par l'API, pas seulement par l'interface) :

- couper les appels entrants retire aussi le boost, en une seule opération ;
- on ne peut pas booster un conseiller dont les appels sont coupés (409) ;
- un compte désactivé n'a pas de commandes modifiables (409) ;
- seuls des booléens stricts sont acceptés — `"false"` est vrai en JavaScript.

L'interface répond immédiatement puis se cale sur ce que le serveur a réellement
enregistré ; un refus restaure l'état précédent et l'explique dans une
notification.

**Ce que ces réglages commandent aujourd'hui.** L'application ne distribue pas
elle-même les appels entrants : l'affectation se fait dans le standard
(Keyyo) et arrive ici par import. Les réglages sont donc **enregistrés et
exposés**, mais **rien en production ne les lit encore** — couper les appels
d'un conseiller ici ne l'empêche pas d'en recevoir tant que le standard ne
consulte pas cette table. Le seul consommateur dans ce dépôt est le simulateur
d'appels de développement (`/api/calls/mock`), qui écarte les conseillers coupés
et favorise les boostés (poids ×3) ; c'est ce qui a permis de vérifier la
sémantique de bout en bout.

### Page admin « Demandes de routage »

`/admin/demandes-routage` (menu Gestion) rassemble ce que les coachs demandent
pour chaque conseiller et ce qui reste à faire **sur le standard (Keyyo / PBX)**.

**Deux états, pas un.** Les interrupteurs du coach sont une *demande*
(`advisor_call_settings`). « Il faut activer / couper / booster ce conseiller sur
le standard » n'est pas une propriété de cette demande : c'est l'**écart** entre
elle et ce qui est réellement appliqué. L'application ne pilote pas Keyyo, elle ne
peut donc pas le deviner ; l'administrateur l'enregistre en cliquant
« Marquer appliqué » (table `advisor_call_applied`). Pas de ligne = valeurs par
défaut des deux côtés, donc un conseiller que personne n'a touché n'a rien à
faire. `lib/routingState.ts` est la seule définition de « à appliquer » —
cartes, filtres, badges et export ne peuvent pas diverger.

Filtres : À appliquer · Appels à activer · Appels à couper · À booster · Boost à
retirer · Routage actif, plus recherche et coach.

**Notifications des actions des coachs.** Chaque action d'un coach est
enregistrée dans la table `routing_notifications` (journal, une ligne par
changement) et signalée à l'administrateur :

| Action du coach | Notification |
|---|---|
| Interrupteur « Appels entrants » | Appels entrants activés / désactivés |
| Bouton « Booster » | Boost activé / retiré (« appels désactivés » quand la coupure l'a retiré) |
| Création d'un conseiller | Conseiller créé |
| Modification d'une fiche (nom, prénom, email, ligne directe, mot de passe) | Fiche modifiée, avec ancienne → nouvelle ligne directe |
| Désactivation / réactivation d'un compte | Compte désactivé / réactivé |

- Sur la page, le panneau **Actions des coachs** se met à jour toutes les 5 s :
  les non lues sont surlignées, une nouvelle action déclenche une alerte (toast)
  et le nombre de non lues s'affiche dans le titre de l'onglet. « Historique »
  montre les 100 dernières actions, lues comprises ; « Voir » filtre le tableau
  sur le conseiller concerné ; « ✓ Lu » / « Tout marquer comme lu » acquittent.
- Sur **toutes les pages admin**, le menu « Demandes de routage » affiche un
  badge avec le nombre de non lues (relu toutes les 10 s) et une alerte apparaît
  à chaque nouvelle action, une seule fois par onglet.
- Le statut « lu » est **partagé** entre administrateurs : la page est une liste
  de travail commune. Les forçages faits par un administrateur sont gardés dans
  l'historique, déjà lus (ce ne sont pas des alertes).
- L'enregistrement ne bloque jamais le coach : si le journal ne peut pas être
  écrit, son changement est quand même sauvegardé et l'erreur est journalisée
  côté serveur.
- La table est **créée automatiquement** au premier usage (nouvelle table, aucune
  table existante modifiée). Si les droits de la base l'empêchent, la page le
  dit : exécuter alors `prisma/sql/010-routing-notifications.sql` (idempotent ;
  une table homonyme de forme incompatible est renommée
  `routing_notifications_old_<date>`, jamais supprimée).
- API (administrateur uniquement) : `GET /api/admin/routing-notifications`
  (`limit`, `after`, `unread=1`, `count=1`) et `POST` avec `{ ids: [...] }` ou
  `{ all: true }` pour marquer lu.

**Actions de l'admin.**

- *Forcer* un réglage (interrupteur / bouton dans le tableau), avec les mêmes
  règles que pour le coach — appliquées par la **même fonction**, donc
  l'administrateur ne peut pas créer un état qu'un coach ne pourrait pas créer.
  Cela modifie la *demande* seulement : le changement apparaît ensuite comme du
  travail restant à faire.
- *Marquer appliqué*, un conseiller ou tous ceux affichés. **Compare-and-set** :
  chaque élément porte l'état que l'admin avait sous les yeux ; il n'est appliqué
  que s'il est toujours celui en base, sinon il est renvoyé en `stale` et rien
  n'est écrit. Approuver revient à affirmer que le standard correspond à un état
  précis ; si le coach vient de changer un interrupteur, l'admin n'a pas fait ce
  travail-là, et l'enregistrer comme fait laisserait standard et application en
  désaccord sans que rien ne le signale.
- *Copier la liste* (TSV, prêt à coller dans un tableur) et *Exporter Excel*. Les
  deux portent sur les lignes **affichées**. L'export reçoit les identifiants
  visibles et relit les valeurs en base, sans second jeu de filtres à maintenir
  côté serveur ; toutes les cellules sont typées texte, de sorte que le zéro
  initial d'un `0988…` et un libellé commençant par `=` restent tels quels.

**Mise à jour en direct.** Pas de canal poussé : l'application tourne sur des
fonctions serverless, qui ne peuvent pas garder une connexion ouverte. Les deux
pages interrogent donc l'API (admin : 5 s, coach : 8 s), seulement quand l'onglet
est visible, et immédiatement au retour sur l'onglet. Mesuré avec deux navigateurs :
~5 s dans les deux sens, sans rechargement. Côté admin, une ligne modifiée par
quelqu'un d'autre est surlignée ; côté coach, un rafraîchissement ne s'applique
jamais par-dessus un interrupteur en cours d'écriture, et une réponse plus
ancienne qu'une écriture qui vient d'aboutir est écartée.

**Accès.** `/admin/*` est désormais gardé côté serveur (`admin/layout.tsx`), comme
`/superviseur` : le layout parent ne vérifiait que l'existence d'une session, un
coach ou un conseiller pouvait donc ouvrir n'importe quelle page admin en tapant
l'URL (l'API refusait les données, mais les écrans et leurs commandes
s'affichaient). Les routes `/api/admin/call-settings*` répondent 403 à tout autre
rôle.

**Diagnostic des erreurs de base.** Les routes de réglages (coach et admin)
traduisent les erreurs Prisma en messages exploitables au lieu du « Erreur de
base de données » générique : table absente (`P2021`) → le fichier SQL à exécuter ;
colonne absente (`P2022`) → la table et la colonne concernées ; pool de connexions
saturé ou coupé (`P2024` / `P2037` / `P1017`) → la piste `connection_limit` ; tout
autre code Prisma → affiché avec son code. Seuls des codes et des noms d'objets,
jamais la requête ni ses valeurs. Pour vérifier d'un coup où en est la base :

```sql
select table_name, column_name, data_type
from information_schema.columns
where table_name in ('advisor_call_settings', 'advisor_call_applied')
order by table_name, ordinal_position;
```

Attendu : `advisor_call_settings` — `userId, isActiveForCalls, isBoosted, updatedAt,
updatedById` ; `advisor_call_applied` — `userId, isActiveForCalls, isBoosted,
appliedAt, appliedById`.

**Migrations, dans l'ordre : `006` puis `007`** (`prisma/sql/`). Chacun est
**convergent**, pas seulement idempotent.

Un `CREATE TABLE IF NOT EXISTS` seul saute une table déjà présente *quelle que soit
sa forme* : une table laissée à moitié construite — un simple `("userId")`, par
exemple — était acceptée sans rien dire, et l'application échouait ensuite sur les
colonnes absentes (Prisma `P2022`). C'est exactement ce qui s'est produit en
production. Les deux fichiers amènent désormais la table à la forme exacte du
modèle Prisma **depuis n'importe quel point de départ** : création si absente,
ajout de chaque colonne manquante, valeurs par défaut pour les lignes existantes,
types / `NOT NULL` / défauts conformes, clé primaire et clé étrangère remplacées
par celles que Prisma attend (quel que soit le nom des anciennes), RLS activé, puis
**vérification** de la forme finale — le script échoue, et tout est annulé (une
seule transaction), si elle n'est pas conforme. Une colonne `userId` d'un mauvais
type est refusée d'entrée avec un message explicite.

Cas d'une table réparée à la main sous d'autres noms : si `advisor_call_applied`
contient `appliedActive` / `appliedActiveForCalls` / `appliedBoosted` (noms qui
n'ont **jamais** existé dans ce dépôt, ni dans le schéma Prisma, ni dans le code),
`007` les **renomme** en `isActiveForCalls` / `isBoosted` quand la colonne
correcte est absente, ce qui conserve les valeurs. Si les deux existent, la bonne
colonne fait foi et l'autre est laissée en place (signalée par un `WARNING`). Les
types sont convertis explicitement (`varchar` → `text`, `timestamp` →
`timestamp(3)`), et toute colonne inconnue `NOT NULL` sans défaut est rendue
nullable pour ne jamais bloquer une écriture de l'application.

Ils ne touchent qu'à leur table (une table de fonctionnalité que personne n'avait pu
utiliser). Les seules lignes supprimées sont celles qui ne pourraient jamais servir :
sans conseiller, doublon pour un même conseiller, ou conseiller disparu. Les
réglages réels d'un conseiller sont conservés tels quels. Si le SQL editor de
Supabase demande confirmation à cause des `DELETE` / `DROP CONSTRAINT`, c'est
attendu.

**Si vous voyez `Colonne manquante en base` ou une erreur Prisma `P2022` : relancez
`006` puis `007`, même s'ils ont déjà été exécutés.** Pour vérifier l'ensemble de la
base (toutes les tables, pas seulement celles-ci) contre le schéma Prisma :

```bash
npm run db:drift    # "-- This is an empty migration." = base conforme
```

Vérifié sur une base de test par `prisma migrate diff` (écart nul) et par un appel
réel de l'application (lecture de la page admin, écriture coach, approbation admin),
depuis 9 états de départ : base neuve ; table réduite à `userId` (le cas réel) ;
deux tables réduites avec une ligne ; sans clé, avec doublons, id `NULL` et ligne
orpheline ; colonnes présentes mais nullables et remplies de `NULL` ; clé étrangère
faite à la main sous un autre nom ; sortie de l'ancien `006` ; réglages réels déjà
présents (conservés) ; et `userId` de type `uuid` (refusé proprement).

L'état « appliqué » est dans une table **à part**, pas en colonnes de
`advisor_call_settings`, parce que Prisma écrit toutes les colonnes d'un modèle à
l'`INSERT`, valeurs par défaut comprises : des colonnes en plus auraient rendu les
interrupteurs du coach dépendants de cette migration. Testé : avec le code déployé
et `advisor_call_applied` absente, login, tableau de bord coach (lecture **et**
écritures), analytics, utilisateurs et appels répondent normalement ; seule cette
page renvoie un 503 qui nomme le fichier SQL à exécuter.

### Conseillers et lignes directes (`prisma/sql/008-conseillers-lignes.sql`)

La liste des conseillers et de leur ligne directe est dans `prisma/data/conseillers-lignes.json`
(44 conseillers, noms **exactement** comme fournis). `npm run db:gen-conseillers` génère le SQL ;
à exécuter dans le SQL editor de Supabase (ré-exécutable, la 2ᵉ fois ne change rien).

- La ligne est écrite au format que l'import compare (`0XXXXXXXXX` : `+33374470362`,
  `33374470362` et `374470362` donnent `0374470362`), donc le « Numéro appelé » d'un export
  Keyyo retrouve le conseiller.
- Un conseiller est reconnu par son nom (casse, accents et ordre prénom/nom ignorés) : s'il
  existe (un seul, rôle CONSEILLER), sa ligne et l'orthographe de son nom sont mis à jour, rien
  d'autre (équipe, coach, mot de passe). Sinon il est **créé** (actif, sans équipe ni coach,
  e-mail `prenom.nom@assurpilot.fr`, mot de passe inutilisable) : un administrateur doit lui
  donner une équipe, un coach et un mot de passe dans *Utilisateurs* — sans équipe ses appels
  n'entrent dans aucune entité. `v_creer_manquants := false` en tête du fichier = mise à jour
  seulement. Les utilisateurs absents de la liste ne sont pas touchés.
- Le tableau final liste chaque conseiller avec un `statut` (`OK` = nom et ligne exacts).
- **Lignes en double dans la liste fournie** (appliquées telles quelles, mais un import ne peut
  attribuer l'appel qu'à l'un des deux) : `0755540595` = ANTOINE ROSSI / RAPHAEL ARNAULT ;
  `0374474976` = Sarah FALION / Karine Gomez.

### Vider l'historique d'appels

```bash
npm run db:purge-calls              # aperçu, ne modifie rien
npm run db:purge-calls -- --yes     # supprime call_results puis calls
npm run db:purge-calls -- --yes --batches   # vide aussi le journal d'imports
```

Le script (`scripts/purge-calls.ts`) supprime **uniquement** l'historique
d'appels, dans une transaction, et compte les tables hors périmètre (users,
teams, phone_lines, call_result_options, keyyo_config, login_logs) avant et
après : si l'une d'elles bouge, il échoue au lieu de se taire.
`call_results` part en premier — c'est une clé étrangère vers `calls`.

Sans accès CLI à la base (Supabase), `prisma/sql/005-purge-calls.sql` fait
exactement la même chose depuis l'éditeur SQL. L'opération est irréversible :
sauvegardez avant si les données comptent.

### Contrats signés

Le classement (`/admin/classement`, `/api/analytics`) est ordonné par
**contrats signés**, avec les devis puis le taux de conversion en départage ;
`?sort=conversion` rétablit l'ordre précédent.

« Contrat signé » est une **donnée**, pas un changement de schéma : c'est une
ligne de `call_result_options` (`CONTRAT_SIGNE`). Sur une base déjà en service,
appliquer `prisma/sql/004-contrat-signe.sql` — idempotent, sans migration ni
reclassement des appels existants, qui resteront donc à 0 contrat tant que
l'option n'est pas utilisée.

**Comment un résultat est compté** (`src/lib/contracts.ts`, `resultKind`) : sur
le **libellé et la valeur** de l'option cochée par le conseiller, sans tenir
compte des accents ni de la casse — pas sur un code unique, car les options sont
libres dans `/admin/resultats`.

| Compteur | Résultats comptés | Exemples |
|---|---|---|
| Contrats signés | le libellé ou la valeur contient « contrat » | Contrats, Contrat signé, `CONTRAT_SIGNE` |
| Devis réalisés | le libellé ou la valeur contient « devis » | Devis, Devis réalisé, Devis envoyé, `DEVIS_REALISE` |

Une formulation négative (« non », « pas », « sans », « aucun », « annulé »,
« refusé », « résilié ») n'est comptée nulle part, et « contrat » l'emporte sur
« devis » : un appel n'est jamais compté deux fois. La même règle sert aux
cartes du tableau de bord, aux statistiques détaillées, au classement, aux
équipes, à l'historique d'un conseiller et au filtre « Devis » de la liste des
appels. Rien n'est réécrit en base : les appels déjà qualifiés sont comptés
immédiatement.

### Appels en temps réel : Notification d'appels Keyyo (webhook)

Référence : [API de notification d'appels Keyyo](https://www.keyyo.com/fr/telephonie-api/notification-appels)
et le « Guide d'utilisation CTI / API / TAPI » Keyyo v1.6.
Keyyo appelle AssurPilot à chaque événement d'une ligne, sans saisie ni import. L'URL se règle **sur la
ligne directe de chaque conseiller**, dans le Manager Keyyo : onglet « Configurer » de la ligne →
« Paramètres avancés » → « CTI » → « API serveur ». Elle est affichée, prête à coller, sur `/admin/keyyo` :

```
https://<app>/api/keyyo/webhook?token=<secret>&account=_ACCOUNT_&caller=_CALLER_&callee=_CALLEE_&callref=_CALLREF_&type=_N_TYPE_&session=_SESSION_ID_&acd=_IS_ACD_&redirecting=_REDIRECTING_NUMBER_&tsms=_TSMS_&dref=_DREF_&drefreplace=_DREF_REPLACE_&version=_N_VERSION_
```

Keyyo remplace les mots-clés à chaque notification : `_ACCOUNT_` la ligne (= le conseiller), `_CALLER_`
l'appelant (= le client ; égal à la ligne : appel **sortant**, ignoré), `_CALLEE_` l'appelé (égal à la ligne :
appel **entrant**), `_CALLREF_` l'appel sur cette ligne, `_N_TYPE_` = `SETUP` / `CONNECT` / `RELEASE`,
`_SESSION_ID_` commun à toutes les lignes qu'un même appel sur un **numéro d'accueil** fait sonner,
`_IS_ACD_` = 1 pour un appel venant d'un numéro d'accueil, `_TSMS_` l'heure de l'événement chez Keyyo (en
millisecondes) : début, décroché et fin d'appel en sont tirés (heure de Paris, comme l'import) ; une URL
sans `_TSMS_` (ancienne) prend l'heure de réception. `_DREF_` identifie le dialogue, `_DREF_REPLACE_` le
dialogue repris (interception, transfert accompagné). Un mot-clé que Keyyo laisse tel quel
(`_SESSION_ID_`…) compte comme vide. Les noms de l'export Keyyo (« Début d'appel », « Numéro
présenté », « Numéro appelé », « Numéro appelant ») sont aussi acceptés, avec le sens de l'import.

| Notification | Dans AssurPilot |
|---|---|
| `SETUP` (initiation) | l'appel apparaît « En cours » chez le conseiller dont la ligne sonne (listes rafraîchies toutes les 10 s) |
| `CONNECT` (connexion) | « Répondu », rattaché au conseiller qui a décroché ; fiche envoyée (AZZUR Santé « APE » + numéro avec son id_user, ProAssur Auto) |
| `RELEASE` (fin) de la ligne qui a décroché | heure de fin et durée |
| `RELEASE` sans décroché | « Manqué » ; fiche envoyée **12 s plus tard s'il est toujours manqué** (sur un numéro d'accueil une autre ligne peut encore décrocher, une interception arrive comme un nouveau dialogue) — sauf si seuls les appels répondus sont envoyés |
| `CONNECT` de la messagerie (numéro répondant de 22 chiffres) | pas un décroché : l'appel reste « En cours » puis « Manqué » |
| `SETUP` avec `_DREF_REPLACE_` (interception par supervision, transfert accompagné) | l'appel repris (celui dont le `_DREF_` correspond) passe au conseiller qui le prend, « Répondu » ; sa fin est le `RELEASE` de ce conseiller. Keyyo y met la ligne qui prend en *appelant* et le client en *appelé* : ce n'est pas traité comme un appel sortant |
| sans type | appel reçu : « Répondu » et fiche envoyée tout de suite |

- **Un seul appel par appel client** : regroupé sur `_SESSION_ID_` (numéro d'accueil), sinon sur `_CALLREF_`
  (sans les deux : même conseiller + même client à 2 minutes près), quel que soit l'ordre ou le nombre de
  notifications (verrou par appel). Les appels entre nos propres lignes et un numéro masqué sont ignorés.
- **Envoi CRM** : même chemin qu'un appel saisi à la main : interrupteur « Envois automatiques »
  d'Intégration AZZUR, une fiche par numéro (journal des envois), lien choisi par l'équipe du conseiller.
- **Sécurité** : jeton secret dans l'URL (ou en-tête `x-keyyo-token`), comparé en temps constant ;
  mauvais jeton = 401, rien n'est écrit. Généré sur `/admin/keyyo` (« Nouvelle URL » l'invalide : à recoller
  sur chaque ligne) ou fixé par `KEYYO_WEBHOOK_TOKEN`. Interrupteur on/off sur la même page.
  En plus, facultatif : `KEYYO_ALLOWED_IPS=83.136.160.79` (adresse d'envoi des notifications selon le
  guide Keyyo ; plusieurs séparées par des virgules) refuse toute autre adresse (403).
  `KEYYO_MISSED_DELAY_MS` règle le délai d'envoi d'un appel manqué (12 000 par défaut, 25 000 au plus).
- **Journal** : `/admin/keyyo` affiche les dernières notifications reçues, les paramètres exacts envoyés par
  Keyyo (sans le jeton) et ce qu'AssurPilot en a fait (table `keyyo_events`, créée au premier usage).
- **Import Excel ensuite** : une ligne de l'export Keyyo qui correspond à un appel déjà reçu par webhook
  (même conseiller, même client, début à 3 minutes près) n'est pas réimportée ; sa durée et son statut
  (répondu / manqué) sont appliqués à l'appel existant.

### Appels en temps réel : webhooks Ringover

Pour les appels qui passent par **Ringover** (numéros Google Ads renvoyés Keyyo → Ringover), trois
endpoints publics, à coller dans le Dashboard Ringover → Développeur → Webhooks (URL affichées, prêtes à
copier, sur `/admin/keyyo`) :

| Webhook Ringover | URL | Effet |
|---|---|---|
| Appels entrants qui sonnent (`ringing`) | `https://<app>/api/ringover/ringing?token=<secret>` | appel « En cours » dans AssurPilot **et fiche envoyée au CRM tout de suite** |
| Appels décrochés | `https://<app>/api/ringover/answered?token=<secret>` | statut « Répondu » seulement |
| Appels raccrochés (et Appels manqués) | `https://<app>/api/ringover/ended?token=<secret>` | fin, durée, « Manqué » tout de suite si personne n'a décroché |

Le webhook **After-Call Work** (workflow n8n existant) n'est pas concerné.

- **Temps réel** : dès que l'appel sonne, l'appel est créé chez le conseiller et la fiche part au CRM (AZZUR
  Santé / ProAssur Auto, selon l'équipe), sans attendre le décroché ni le raccroché. L'écran du conseiller
  et l'historique des appels se rafraîchissent toutes les 2 s. L'envoi suit l'interrupteur « Envois
  automatiques » de `/admin/azzur`.
- **Une seule fiche par appel** : l'appel est repéré par le `call_id` Ringover. Qu'il sonne sur plusieurs
  postes, que Ringover renvoie l'événement ou que décroché / raccroché suivent, il n'y a qu'un appel et qu'un
  envoi (verrou par appel + marque « envoyé »). Décroché et raccroché ne renvoient **rien** au CRM ; un
  appel manqué passe « Manqué » tout de suite (plus d'attente de 12 s), sa fiche étant déjà partie à la
  sonnerie. Une sonnerie arrivée en retard, après le raccroché, ne rouvre pas l'appel.
- **Trois informations seulement** sont prises de Ringover et gardées : le **numéro du conseiller**
  (`to_number`, le numéro appelé), le **numéro du client** (`from_number`) et l'**heure exacte de
  sonnerie** (`timestamp`, en heure de Paris ; c'est l'heure de l'appel). Le journal ne stocke que
  celles-ci (plus l'identifiant `call_id`) ; ni nom, ni e-mail de l'agent Ringover.
- **Filtre** : seuls les appels **entrants** (`direction` = `inbound`) vers **un de nos conseillers** :
  1. le numéro appelé est le **numéro d'un conseiller actif** (champ téléphone de sa fiche AssurPilot) —
     c'est le cas d'un renvoi du standard Keyyo vers le numéro Ringover du conseiller, où Ringover ne dit
     en général rien du renvoi ;
  2. ou l'appel vient d'une **ligne du standard Keyyo**, lue dans le payload (champ de renvoi
     `redirected_from`, `transferred_from`, `metadata`… qui nomme une ligne du standard, ou numéro appelé
     qui en est une).

  Sortants et internes : ignorés sans rien enregistrer. Un appel entrant vers un autre numéro est ignoré
  **et noté au journal** avec sa raison : si un conseiller manque, renseignez son numéro Ringover sur sa
  fiche. Les numéros masqués sont ignorés.
- **Bonne agence, bon conseiller, bon client** : l'agence de cette ligne est prioritaire pour trouver le
  conseiller — parmi les comptes que désignent l'utilisateur Ringover (lien mémorisé, e-mail, nom), celui de
  l'agence ; si c'est le compte de l'autre agence, le compte de la même personne dans cette agence (une
  personne peut avoir un compte CPA et un compte ALM) ; deux homonymes sont départagés par l'agence. Le lien
  utilisateur Ringover → conseiller est mémorisé **par agence** (`ringover:user:<id>@CPA`). Si seul un
  conseiller de l'autre agence correspond, l'appel lui est attribué et le journal le signale. Le client est
  `from_number` ; si c'est une de nos lignes (le standard présentant sa ligne lors du renvoi), le numéro
  d'origine est pris dans `original_caller`, `original_from_number`, `customer_number`…, sinon l'appel n'est
  pas créé (journal : « numéro de l'appelant absent »).
- **Lignes du standard ↔ agences ↔ équipes ↔ conseillers** (`src/lib/keyyoStandard.ts`) : chaque ligne du
  standard est rattachée à son équipe sur la page Lignes (`phone_lines.teamId`) — Ligne santé ALM → Standard
  Santé ALM (« Équipe sante ALM », agence ALM), Ligne auto ALM → Standard Auto ALM, Ligne santé CPA →
  Standard Santé CPA, Ligne auto CPA → Standard Auto CPA. L'**équipe** fixe l'agence et l'espace (le libellé
  seulement à défaut) ; ses conseillers actifs sont ceux de la ligne. Pour un appel Ringover, le conseiller
  de **l'équipe de la ligne** est préféré, puis celui de la même agence (même personne avec plusieurs
  comptes, homonymes). `/admin/keyyo` affiche cette correspondance par agence (équipe, conseillers, e-mails,
  « lié à Ringover ») et signale ce qui empêcherait une attribution sûre :
  ligne sans équipe, équipe sans conseiller, deux comptes actifs au même nom ou au même numéro.
- **Conseiller, équipe, agence** : le conseiller est celui dont le numéro a été appelé ; son équipe donne
  l'agence (CPA / ALM), la ligne du standard (colonne « Ligne ») et le lien CRM. Si le numéro appelé est une
  ligne du standard (ou est partagé par deux comptes), l'utilisateur Ringover du payload sert seulement à
  retrouver le conseiller (lien mémorisé, e-mail, nom), sans être enregistré. L'appel garde dans
  `rawMeta.trace` la ligne du standard, l'agence et le numéro Ringover appelé.
- **CPA / ALM sans ambiguïté** : une ligne du standard appartient à une seule équipe, donc à une seule agence ;
  un conseiller d'une autre agence ou d'une autre équipe que la ligne est signalé au journal.
- **Sécurité** : le jeton secret de `/admin/keyyo` (le même que Keyyo, « Nouvelle URL » change les deux)
  dans l'URL ou l'en-tête `x-ringover-token`, **ou** la signature Ringover (`X-Ringover-Webhook-Signature`,
  JWT HS512) vérifiée avec la clé du webhook mise dans `RINGOVER_WEBHOOK_SECRET`. Sinon 401, rien n'est
  écrit. L'interrupteur et le journal de `/admin/keyyo` s'appliquent aussi.

### Leads d'un site externe : `POST /api/leads/proassur/auto-alm`

Point d'entrée pour un formulaire d'un **autre site** (Auto ALM). Il ne change rien à la logique
existante : il crée un appel de plus et utilise l'envoi CRM existant.

```
POST https://<app>/api/leads/proassur/auto-alm
Authorization: Bearer <WEB_LEADS_TOKEN>        (ou en-tête x-lead-token)
Content-Type: application/json

{ "nom": "Dupont", "prenom": "Marie", "telephone": "0612345678", "email": "marie.dupont@example.com",
  "code_postal": "75011", "date_naissance": "1985-04-12", "commentaire": "Devis auto Clio 2019",
  "source": "site-auto-alm", "consentement": true }
```

- **Champs** : `telephone` obligatoire (`06…`, `+336…`, `336…`) ; les autres facultatifs. Noms anglais
  acceptés aussi (`phone`, `firstname`, `lastname`, `zip`…) ; `date_naissance` en `AAAA-MM-JJ` ou
  `JJ/MM/AAAA`. Champ caché anti-robot `website` : rempli = réponse 200, rien n'est fait.
- **Ce que fait la route** : (1) enregistre un appel « En cours » de l'équipe « Équipe auto ALM », ligne
  « Ligne auto ALM », `rawMeta.source = "web-lead"` avec les champs du formulaire, attribué au conseiller
  de `WEB_LEADS_AUTO_ALM_ADVISER_EMAIL` (membre actif de l'équipe) s'il est réglé ; (2) l'envoie à
  ProAssur par le lien **AUTO_ALM existant**, avec l'envoi existant (`pushCallToAzzur`), les mêmes
  interrupteurs d'Intégration AZZUR (« Intégration » et « Envois automatiques ») et le même journal
  (une fiche par numéro). Seule différence, pour ce lead uniquement : les champs nom / prénom du lien
  (`NomTxt`, `PrenomTxt`) reçoivent le nom et le prénom du formulaire ; le lien enregistré n'est pas
  modifié. L'e-mail, le code postal… restent dans AssurPilot (le lien ProAssur n'a pas de champ pour eux).
- **Réponses** : `201 {"ok":true,"leadId":"…","proassur":"envoyé à ProAssur","sent":true}` ; même
  numéro dans les 10 minutes : `200` avec le lead déjà créé (`"duplicate":true`) ; `401` jeton ;
  `422` champs (`"fields":{…}`) ; `503` si `WEB_LEADS_TOKEN` n'est pas réglé. Si l'envoi est désactivé,
  le lead est enregistré et `proassur` dit pourquoi il n'est pas parti.
- **Sécurité** : `WEB_LEADS_TOKEN` (Vercel, 16 caractères au moins) — à appeler depuis le **serveur** du
  site, pas depuis le navigateur (un jeton dans une page web est public). `WEB_LEADS_ALLOWED_ORIGINS`
  (origines séparées par des virgules) ajoute les en-têtes CORS pour ces origines seulement.

### WhatsApp Cloud API

Conversations WhatsApp avec les clients, dans l'application (`src/lib/whatsapp/`).

- **Qui voit quoi** (`src/lib/whatsapp/scope.ts`, même règle que les appels) : le conseiller voit
  les conversations dont il est propriétaire et celles qu'il a lui-même lancées (`initiatedById`), même
  réattribuées ensuite (en lecture seule dans ce cas) ; le coach voit les siennes et celles de ses conseillers
  directs (`superviseurId`), ainsi que la file « Non attribuées » (pour attribuer le client à lui-même ou
  à un de ses conseillers) ; l'administrateur voit tout, y compris cette file. **Écrire** : le propriétaire,
  son coach (conseiller direct) ou un administrateur, sans reprendre la conversation ; chaque message
  sortant affiche son auteur (`wa_messages.sentById`), et les mêmes règles de fenêtre s'appliquent à tous.
- **Propriétaire d'un client** : à la création de la conversation, le premier conseiller (ou coach)
  actif qui a eu ce numéro en appel — la personne du badge « Déjà contacté par ». Sinon, la
  conversation va dans la file non attribuée. L'admin attribue à n'importe qui ; un coach, à lui-même
  ou à ses conseillers (y compris une conversation de la file non attribuée) (`PATCH /api/whatsapp/conversations/:id`).
- **Nouvelle conversation** (`POST /api/whatsapp/conversations`) : numéro du client (06…, +33…, 0033…
  ou international), conseiller (le conseiller pour lui-même ; le coach pour lui-même ou ses conseillers ;
  l'admin pour n'importe qui ou la file), modèle approuvé et ses variables, avec l'aperçu exact du message
  avant l'envoi. Un client déjà suivi par un conseiller que l'on ne voit pas est refusé (409), jamais repris.
- **Modèles** (`src/lib/whatsapp/templates.ts`) : statut, catégorie, langue et texte lus chez Meta
  (`/{WABA}/message_templates`, cache 5 min) ; seuls les modèles approuvés s'envoient. La variable
  conseiller (`{{2}}` des modèles ALM, réglable par `WHATSAPP_TEMPLATE_ADVISER_PARAM`) est toujours remplie
  par le serveur avec « Prénom Nom » du conseiller de la conversation (l'expéditeur si elle n'est pas
  attribuée), quoi que le navigateur envoie. **Modèles par pôle** : chaque modèle déclare ses pôles
  (`src/lib/whatsapp/rules.ts` ; les 3 modèles ALM sont Santé ALM). Un conseiller ne voit que ceux de son
  pôle, et l'envoi d'un modèle d'un autre pôle est refusé par le serveur (400) ; coachs et administrateurs
  voient la liste filtrée sur le pôle du conseiller de la conversation. Les modèles d'un nouveau pôle, une fois
  approuvés chez Meta, se déclarent sans code dans `WHATSAPP_TEMPLATES`
  (`[{"name":"auto_confirmation","label":"Auto - confirmation","poles":["AUTO_ALM"]}]`).
- **Dispatching** (`src/lib/whatsapp/dispatch.ts`, pages « Dispatching WhatsApp ») : interrupteur général
  (administrateur) et un interrupteur par conseiller, désactivé par défaut, réglable par le coach pour son
  équipe (un par un ou « Tout activer ») et par l'admin pour tous. Activé, une **nouvelle** conversation
  entrante va à un conseiller **du pôle du numéro** sur lequel le client écrit (Santé ALM pour le numéro actuel,
  pour que sa fiche AZZUR parte tout de suite) : celui qui a déjà eu le client en appel s'il est activé, sinon tour à tour au conseiller
  activé servi il y a le plus longtemps ; personne d'activé : file « Non attribuées ». Rien n'est attribué à
  un conseiller désactivé. Indépendant des réglages d'appels (`AdvisorCallSettings`). Désactivé : règle
  ci-dessus (premier conseiller en appel, sinon la file).
- **Images, vocaux, vidéos, documents reçus** (`src/lib/whatsapp/media.ts`) : le webhook garde l'id du
  média ; le fichier est téléchargé chez Meta juste après (`waitUntil`), sinon à la première ouverture, et
  stocké dans `wa_media` (Meta le supprime après ~30 jours). `GET /api/whatsapp/media/:messageId` ne le sert
  qu'à qui voit la conversation (404 sinon). Affichage : image, lecteur audio, lecteur vidéo, lien de
  téléchargement pour les documents (jamais affichés dans la page), et un lien **Télécharger** sous chaque
  fichier, images comprises (`?download=1`). Limite : 4 Mo par fichier (réponse Vercel plafonnée à 4,5 Mo) ;
  au-delà, « trop volumineux ».
- **Fichiers et vocaux envoyés** (`POST /api/whatsapp/conversations/:id/files`, `src/lib/whatsapp/outboundMedia.ts`) :
  trombone, glisser-déposer ou coller une image, et bouton micro pour un message vocal, dans la fenêtre de 24 h
  seulement. Formats acceptés par WhatsApp : JPEG/PNG (une autre image, ou une photo de plus de 4 Mo, est
  convertie en JPEG par la page), PDF, Word, Excel, PowerPoint, texte, MP3/M4A/AAC/OGG, MP4. Le vocal
  enregistré par Chrome/Edge (WebM) est réécrit en Ogg Opus, le format des notes vocales WhatsApp, sans
  réencodage (`src/lib/whatsapp/webmToOgg.ts`). Le fichier est envoyé à Meta (`/{phone-number-id}/media`) et
  gardé dans `wa_media`. 4 Mo au plus (requête Vercel plafonnée à 4,5 Mo).
- **Leads Meta** (`src/lib/whatsapp/capi.ts`) : un client venu d'une publicité « click to WhatsApp » est
  repéré par le `referral` de son message (annonce, titre, `ctwa_clid`) et marqué « Pub Meta ». Le
  conseiller, son coach ou un administrateur le qualifie : Intéressé, Curieux ou Pas intéressé (filtre de la
  liste, dont « Pub Meta à qualifier »). Une qualification associée à un événement (par défaut Intéressé →
  `QualifiedLead`, réglable par `META_CAPI_EVENTS`) est envoyée à la **Conversions API** de Meta
  (`action_source: business_messaging`, identifiant de clic seulement : ni nom, ni numéro, ni message), une
  fois par client, et journalisée (`wa_conversion_events`). Désactivé tant que `META_CAPI_DATASET_ID` est vide.
  L'événement porte le compte WhatsApp Business du numéro sur lequel le client a écrit ; Meta attend le dataset
  relié à ce compte (`GET /{waba-id}/dataset`) et un jeton avec `whatsapp_business_manage_events`. Un dataset
  différent par compte : `META_CAPI_DATASETS` (`{"<waba-id>":"<dataset-id>"}`).
- **Fiches AZZUR par numéro / pôle** (`src/lib/whatsapp/azzur.ts`, carte de `/admin/whatsapp/config`) :
  chaque numéro WhatsApp appartient à un **pôle** (Santé ALM, Auto ALM, Santé CPA, Auto CPA ; ligne
  `whatsapp:pole:<phone_number_id>` dans `azzur_routes`, Santé ALM par défaut), et chaque pôle a **son lien
  MER** (`whatsapp:azzur:<PÔLE>`, collé sur la page, avec `cle_ws` : jamais dans le code, les logs ou le
  navigateur). Une conversation prend le pôle du numéro sur lequel le client a écrit en premier. Quand un
  **client écrit** et que sa conversation a un conseiller **de ce pôle** (dispatching, historique d'appels ou
  attribution), une fiche est créée dans AZZUR via le web service MER, avec l'`id_user` du conseiller (mêmes
  règles que les appels) et la provenance du lien du pôle (`id_prov=54` pour Santé ALM). Nom de la fiche : nom
  du profil WhatsApp (« Jean Dupont » → prénom Jean, nom Dupont), sinon « Whatsapp Assurpilot » ; commentaire :
  date et début du premier message ; date de naissance et CP fictifs dérivés du numéro, comme pour les appels.
  Une fiche par conversation (`wa_conversations.azzur*`), journal `azzur_sends` (lien `WHATSAPP_<PÔLE>`).
  Rien pour une conversation **démarrée par un conseiller** (son premier message part avant celui du client,
  même si le client répond dans la seconde) ; une conversation **ouverte par le client** (pub Meta, nouveau
  contact…) part chez le conseiller attribué, même si un conseiller la relance ensuite par modèle. Interrupteur
  propre, **désactivé par défaut**, et l'interrupteur général de `/admin/azzur` doit être actif.
  **Clients sans fiche** : la carte liste les conversations clients des 30 derniers jours sans fiche, avec la
  raison (interrupteur coupé au moment du message, lien du pôle manquant, pas de conseiller, conseiller d'un
  autre pôle, échec…), et « Créer les fiches manquantes » rattrape celles qui peuvent partir. Un envoi
  interrompu (« En cours » depuis plus de 10 min) peut être repris. MER ne fait que **créer** : les messages
  suivants restent dans AssurPilot. Nouveau numéro d'un autre pôle : il doit d'abord être reçu par le webhook
  (variables de numéro), puis on lui choisit son pôle et on colle le lien MER de ce pôle.
- **Alertes de nouveaux messages** (`src/components/ui/WhatsAppNotifier.tsx`, `GET /api/whatsapp/notifications`) :
  sur toutes les pages, à chaque message d'un client, un son (deux notes générées, sans fichier), un pop-up en
  haut à droite et, si l'onglet est en arrière-plan et que l'utilisateur l'a autorisé, une notification du
  navigateur. Un clic ouvre la conversation (`/…/whatsapp?c=<id>`). Alertés : le conseiller attribué, et les
  administrateurs et coachs pour les conversations non attribuées. Pas d'alerte pour la conversation ouverte à l'écran,
  ni deux fois si plusieurs onglets sont ouverts. Le son se coupe ou se rallume depuis le pop-up ou en bas du menu
  (« Son WhatsApp », réglage gardé dans le navigateur) ; le même endroit propose d'autoriser les notifications
  du navigateur. Interrogation toutes les 10 s (pas de push sur Vercel), ralentie par le navigateur en
  arrière-plan ; le son ne peut jouer qu'après un premier clic dans la page (règle des navigateurs).
- **Fenêtre de 24 h** (`src/lib/whatsapp/rules.ts`, `composerState`) : texte libre, fichiers et vocaux
  seulement dans les 24 h qui suivent le dernier message du client **sur le numéro qui envoie** (« 24 h
  ouverte ») ; sinon un modèle (« Modèle requis »). Un modèle envoyé fenêtre fermée (premier message ou
  relance) met la conversation « En attente du client » : plus aucun envoi, modèle compris, jusqu'à sa
  réponse, ou 24 h sans réponse (retour à « Modèle requis »). Dès que le client répond, la conversation
  s'utilise comme un WhatsApp classique. Les routes d'envoi refusent le reste (409).
- **Statuts** : `pending` → `sent` → `delivered` → `read`, ou `failed` avec le message d'erreur de Meta.
  Les statuts ne reviennent jamais en arrière quand Meta les envoie dans le désordre.
- **Webhook** `GET|POST /api/whatsapp/webhook` : vérification Meta (`WHATSAPP_VERIFY_TOKEN`), puis
  messages entrants et statuts, acceptés seulement avec une signature `X-Hub-Signature-256` valide
  (`WHATSAPP_APP_SECRET`). Un message reçu deux fois n'est enregistré qu'une fois. Les événements d'un
  numéro qui n'est pas le nôtre sont ignorés.
- **Numéro principal / backup** (`/admin/whatsapp/config`, administrateur seul) : les deux numéros sont
  définis par variables d'environnement ; la bascule choisit le numéro d'envoi et est journalisée
  (`wa_switch_log`). Les deux numéros continuent de recevoir.
- **Numéro dédié par pôle** (`src/lib/whatsapp/config.ts`) : `WHATSAPP_<PÔLE>_PHONE_NUMBER_ID`,
  `_WABA_ID` et `_DISPLAY_NUMBER` (pôles `AUTO_ALM`, `SANTE_ALM`, `AUTO_CPA`, `SANTE_CPA`), chacun dans son propre
  compte WhatsApp Business si besoin. Ce qui arrive sur ce numéro appartient à ce pôle (dispatching, fiche AZZUR) ;
  une conversation est écrite depuis le numéro sur lequel le client a écrit, sinon depuis celui du pôle de son
  conseiller ; un pôle sans numéro dédié utilise le numéro principal / backup actif. Les modèles d'un pôle sont lus
  et envoyés dans le compte WhatsApp de son numéro (`alm_auto_premier_contact` pour Auto ALM) ; un modèle absent
  de ce compte chez Meta ne s'envoie pas. Les modèles « Message libre » (`alm_message_conseiller` pour Santé ALM,
  `alm_message_conseiller_auto` pour Auto ALM, texte `FREE_TEMPLATE_BODY` de `rules.ts`) donnent aux administrateurs une zone de
  saisie quand la fenêtre de 24 h est fermée et que le client a déjà écrit : ce qu'ils
  écrivent part dans la variable `{{2}}` ; tant que Meta ne les a pas approuvés, seule la liste des modèles s'affiche. Le webhook est le même : l'app Meta doit être abonnée à chaque compte
  WhatsApp (`POST /{waba-id}/subscribed_apps`) et le jeton doit y avoir accès.
- **Tables** : `wa_conversations`, `wa_messages`, `wa_switch_log`, `wa_dispatch`, `wa_media`,
  `wa_conversion_events` (+ colonnes `wa_conversations.initiatedById`, `wa_conversations.azzur*`,
  `wa_conversations.ad*/ctwaClid/lead*`, `wa_messages.mediaId/mediaMime/mediaFilename`) — créées par
  l'application au premier usage ; sinon `prisma/sql/011-whatsapp.sql`, `012-whatsapp-dispatch.sql`,
  `013-whatsapp-azzur.sql` puis `015-whatsapp-leads.sql`.
- **Variables** : voir la section WhatsApp de `.env.example`.

### Import de fichiers d'appels

`POST /api/calls/import` (multipart, champ `file`, `preview=true` pour un essai
à blanc) accepte `.xlsx`, `.xls` et `.csv` jusqu'à 10 Mo. Les en-têtes sont
reconnus sans tenir compte de la casse, des accents ni des séparateurs, les CSV
UTF-8 comme Latin-1 sont décodés correctement, et un numéro de conseiller ayant
perdu son zéro initial (conversion numérique du tableur) est rattrapé.

Une ligne n'est écartée comme **doublon** que si le numéro client,
l'horodatage **exact** et la durée **exacte** correspondent tous les trois à un
appel déjà en base — ou à une ligne précédente du même fichier. Deux appels du
même numéro à des heures différentes, ou à la même heure avec des durées
différentes, sont deux appels et s'importent tous les deux.

Le regroupement des rappels appartient à la **lecture** (`?group=1`, la case
« Regrouper les doublons »), pas à l'entrée. Bloquer sur le numéro seul a été
essayé puis annulé : sur un export réel, 85 lignes sur 104 étaient refusées,
parce qu'un prospect qui rappelle est le cas normal — le même numéro figurait à
18:14:37 pour 18:25 et à 18:14:13 pour 7 secondes, deux appels manifestement
distincts, et seul le premier survivait. Un appel écarté à l'import est perdu ;
un doublon affiché se replie d'un clic.

La tolérance de ±60 s qui a existé faisait porter toute la décision par le
numéro et la durée : un prospect rappelant dans la minute, ou deux fois pour la
même durée — et tout appel manqué dure 0 seconde — voyait sa deuxième ligne
disparaître sans trace.

Deux précisions sur la clé :

- le conseiller en fait partie, en quatrième champ. Les exports de l'opérateur
  contiennent plusieurs lignes pour un même numéro au même horodatage, une par
  poste sonné ; sans ce champ elles fusionneraient. Il ne peut qu'écarter
  **moins** de lignes, jamais plus ;
- le numéro est normalisé (`normalizePhone`), donc un ré-export écrit
  `+33611223344` reconnaît ses propres lignes stockées `0611223344`. L'horodatage
  et la durée étant exacts, cela ne peut pas confondre deux appels distincts.

La comparaison se fait à la seconde : `parseDate` produit des horodatages à la
seconde entière quel que soit le format lu, donc un écart inférieur à la seconde
ne peut venir que d'un aller-retour de format, jamais de deux appels réels.
L'aperçu affiche les secondes, puisque ce sont elles qui décident.

Un fichier dont toutes les lignes sont déjà connues renvoie un succès avec
`importedRows: 0` plutôt qu'une erreur : re-déposer un export est le cas normal,
pas un échec.
