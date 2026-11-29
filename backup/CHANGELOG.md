# Changelog

## [0.18.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.17.4...backup-v0.18.0) (2026-11-28)


### Features

* **backup:** support scoped Azure SAS credentials ([#2002](https://github.com/bcit-tlu/hriv/issues/2002)) ([3853b0b](https://github.com/bcit-tlu/hriv/commit/3853b0b06128ad5eb09fff7805a433bde9020e68))

## [0.17.4](https://github.com/bcit-tlu/hriv/compare/backup-v0.17.3...backup-v0.17.4) (2026-11-11)


### Documentation

* fix README table padding so prettier check passes ([#1839](https://github.com/bcit-tlu/hriv/issues/1839)) ([409c234](https://github.com/bcit-tlu/hriv/commit/409c234b4eb3c4449fa4d2c51360428c0fb750a9))

## [0.17.3](https://github.com/bcit-tlu/hriv/compare/backup-v0.17.2...backup-v0.17.3) (2026-11-09)


### Documentation

* add recommended Longhorn StorageClasses for split media volumes ([#1812](https://github.com/bcit-tlu/hriv/issues/1812)) ([5862c45](https://github.com/bcit-tlu/hriv/commit/5862c45f53de6176fda26653d3a38ea1b20be43f))

## [0.17.2](https://github.com/bcit-tlu/hriv/compare/backup-v0.17.1...backup-v0.17.2) (2026-11-08)


### Bug Fixes

* **backup:** bind the barman catalog directory name as the CNPG backupID ([#1809](https://github.com/bcit-tlu/hriv/issues/1809)) ([9e9fde2](https://github.com/bcit-tlu/hriv/commit/9e9fde2775f7e47ea752d5ce2c5d6e1a2963df65))

## [0.17.1](https://github.com/bcit-tlu/hriv/compare/backup-v0.17.0...backup-v0.17.1) (2026-11-08)


### Bug Fixes

* **backup:** bind barman backup_id, not backup_name, as the CNPG recovery backupID ([#1803](https://github.com/bcit-tlu/hriv/issues/1803)) ([28feff4](https://github.com/bcit-tlu/hriv/commit/28feff42008f8d63fec3f093b94db3f48344855a))

## [0.17.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.16.8...backup-v0.17.0) (2026-11-08)


### Features

* **backup:** record the Alembic head in the recovery manifest ([#1795](https://github.com/bcit-tlu/hriv/issues/1795)) ([1fb8a68](https://github.com/bcit-tlu/hriv/commit/1fb8a68d1e6a1da031344d0088e6969b00c97e30))
* **restore-validation:** validate the restored Alembic head against the manifest ([#1796](https://github.com/bcit-tlu/hriv/issues/1796)) ([d1812dc](https://github.com/bcit-tlu/hriv/commit/d1812dc6b9863e83a9493eadfc6eaceb83f0843f))

## [0.16.8](https://github.com/bcit-tlu/hriv/compare/backup-v0.16.7...backup-v0.16.8) (2026-11-04)


### Bug Fixes

* join barman serverName into restore-validation catalog prefix ([#1751](https://github.com/bcit-tlu/hriv/issues/1751)) ([84cef18](https://github.com/bcit-tlu/hriv/commit/84cef18e474ee3ca393c6f96f6a6e604e9c0ddb9))

## [0.16.7](https://github.com/bcit-tlu/hriv/compare/backup-v0.16.6...backup-v0.16.7) (2026-11-04)


### Bug Fixes

* bind explicit CNPG backupID for cross-timeline restores ([#1747](https://github.com/bcit-tlu/hriv/issues/1747)) ([b5e0517](https://github.com/bcit-tlu/hriv/commit/b5e0517b98f90ea84a2e306165522cc56120c2d5))

## [0.16.6](https://github.com/bcit-tlu/hriv/compare/backup-v0.16.5...backup-v0.16.6) (2026-09-28)


### Documentation

* prettier-format domain-model.md ([#1435](https://github.com/bcit-tlu/hriv/issues/1435)) ([1a9fd81](https://github.com/bcit-tlu/hriv/commit/1a9fd810aaad697e9f73d096cbd1c207815fbab7))

## [0.16.5](https://github.com/bcit-tlu/hriv/compare/backup-v0.16.4...backup-v0.16.5) (2026-09-25)


### Bug Fixes

* **security:** update fixable Python deps and slim backup/restore-validation images ([#1374](https://github.com/bcit-tlu/hriv/issues/1374)) ([899e1fb](https://github.com/bcit-tlu/hriv/commit/899e1fbc2ad6f0c16f6f6444ea1b24e4c432de90))

## [0.16.4](https://github.com/bcit-tlu/hriv/compare/backup-v0.16.3...backup-v0.16.4) (2026-09-24)


### Bug Fixes

* **backup:** make archive lock uid-agnostic and fail closed on setup errors ([#1359](https://github.com/bcit-tlu/hriv/issues/1359)) ([0c44c32](https://github.com/bcit-tlu/hriv/commit/0c44c32dce1cd0b04ae2360b19f05615373a1b0d))

## [0.16.3](https://github.com/bcit-tlu/hriv/compare/backup-v0.16.2...backup-v0.16.3) (2026-09-23)


### Documentation

* note backupChild pin bump in release flow ([#1336](https://github.com/bcit-tlu/hriv/issues/1336)) ([6410d97](https://github.com/bcit-tlu/hriv/commit/6410d97e2290f98cc563527709b309e253da9922))

## [0.16.2](https://github.com/bcit-tlu/hriv/compare/backup-v0.16.1...backup-v0.16.2) (2026-09-23)


### Documentation

* split AGENTS.md into per-directory rules and modularize testing-hriv skill ([#1349](https://github.com/bcit-tlu/hriv/issues/1349)) ([c472292](https://github.com/bcit-tlu/hriv/commit/c4722924ccb04f03ffd6c2a602e7f74fb23c061e))

## [0.16.1](https://github.com/bcit-tlu/hriv/compare/backup-v0.16.0...backup-v0.16.1) (2026-09-18)


### Bug Fixes

* report database metrics for production recovery archives ([#1325](https://github.com/bcit-tlu/hriv/issues/1325)) ([31cab2b](https://github.com/bcit-tlu/hriv/commit/31cab2b83776072e3ed01f0b82b9cb8043e4c3d3))

## [0.16.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.15.1...backup-v0.16.0) (2026-09-17)


### Features

* **jobs:** instrument durable tile rebuild and add scale fixture ([#1189](https://github.com/bcit-tlu/hriv/issues/1189)) ([#1318](https://github.com/bcit-tlu/hriv/issues/1318)) ([c6faa86](https://github.com/bcit-tlu/hriv/commit/c6faa869bf6129a3fbbd8d685fa411cfbaafd0d3))

## [0.15.1](https://github.com/bcit-tlu/hriv/compare/backup-v0.15.0...backup-v0.15.1) (2026-09-13)


### Bug Fixes

* publish post-fence recovery boundary ([#1277](https://github.com/bcit-tlu/hriv/issues/1277)) ([3cb13df](https://github.com/bcit-tlu/hriv/commit/3cb13dfa4f7ce6e2de3c4b82cde8de1202ebaa29))

## [0.15.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.14.0...backup-v0.15.0) (2026-09-12)


### Features

* **backup:** add read-only stateless restore ([#1256](https://github.com/bcit-tlu/hriv/issues/1256)) ([7d31d1c](https://github.com/bcit-tlu/hriv/commit/7d31d1c9d3d2fc0b319894a1a435a15853000342))
* **restore:** orchestrate isolated core recovery ([#1259](https://github.com/bcit-tlu/hriv/issues/1259)) ([08bd4ee](https://github.com/bcit-tlu/hriv/commit/08bd4ee2dc066ddb371726b31a45ba2f093a08dc))


### Bug Fixes

* **backup:** accept Azure list ETag format ([#1257](https://github.com/bcit-tlu/hriv/issues/1257)) ([2a53917](https://github.com/bcit-tlu/hriv/commit/2a539178e3977f09667058e9baf812f0222fabf6))
* **backup:** anchor bounded Azure reads ([#1258](https://github.com/bcit-tlu/hriv/issues/1258)) ([2a31e42](https://github.com/bcit-tlu/hriv/commit/2a31e42ddd7d8476ec171d042e52df3cab6590de))


### Documentation

* **restore:** define isolated validation contract ([#1254](https://github.com/bcit-tlu/hriv/issues/1254)) ([086b8f1](https://github.com/bcit-tlu/hriv/commit/086b8f1bd36969cabd55dc7bf764edaa176ae1fa))

## [0.14.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.13.1...backup-v0.14.0) (2026-09-09)


### Features

* **backup:** add server-side on-demand jobs ([#1244](https://github.com/bcit-tlu/hriv/issues/1244)) ([228e04d](https://github.com/bcit-tlu/hriv/commit/228e04d9b517175f6a2edacd3c47e933b4f12d94))


### Bug Fixes

* **backup:** schedule on-demand jobs with deployment ([#1247](https://github.com/bcit-tlu/hriv/issues/1247)) ([b7d6ee6](https://github.com/bcit-tlu/hriv/commit/b7d6ee634db6c17a142dcf4c0b2b13e0be1e4f36))

## [0.13.1](https://github.com/bcit-tlu/hriv/compare/backup-v0.13.0...backup-v0.13.1) (2026-09-09)


### Bug Fixes

* **backup:** harden chart credentials and runtime ([#1242](https://github.com/bcit-tlu/hriv/issues/1242)) ([f8bc93b](https://github.com/bcit-tlu/hriv/commit/f8bc93b0b6d8c50d04e16656fbe13acad3210b93))

## [0.13.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.12.3...backup-v0.13.0) (2026-09-08)


### Features

* stream coordinated recovery archives ([#1234](https://github.com/bcit-tlu/hriv/issues/1234)) ([7fc893d](https://github.com/bcit-tlu/hriv/commit/7fc893d0447819755b21f7254f62b6021c94580d))


### Bug Fixes

* fence backup recovery targets with archived WAL ([#1239](https://github.com/bcit-tlu/hriv/issues/1239)) ([90c186e](https://github.com/bcit-tlu/hriv/commit/90c186e25f0a180f763bcc84c0f4063f5aad03f0))

## [0.12.3](https://github.com/bcit-tlu/hriv/compare/backup-v0.12.2...backup-v0.12.3) (2026-08-31)


### Bug Fixes

* **backup:** give each backup run a collision-resistant snapshot identity ([#1144](https://github.com/bcit-tlu/hriv/issues/1144)) ([b31578f](https://github.com/bcit-tlu/hriv/commit/b31578f7ba50e085d7c692a5e6ecf67421ae9136))
* **backup:** merge shared backup state so concurrent runs cannot clobber it ([#1143](https://github.com/bcit-tlu/hriv/issues/1143)) ([06c121e](https://github.com/bcit-tlu/hriv/commit/06c121edb6962688454ba9f60d0528077f5ae9c1))
* **backup:** use unique temp files for backup state writes and fix chart/CI gaps ([#1132](https://github.com/bcit-tlu/hriv/issues/1132)) ([eec7548](https://github.com/bcit-tlu/hriv/commit/eec75487dacfca42075c6a149b4e5a9f0aec2a2b))

## [0.12.2](https://github.com/bcit-tlu/hriv/compare/backup-v0.12.1...backup-v0.12.2) (2026-07-20)


### Bug Fixes

* **backup:** preserve OTEL log handlers so backup log format is applied ([#957](https://github.com/bcit-tlu/hriv/issues/957)) ([5803eea](https://github.com/bcit-tlu/hriv/commit/5803eea092207e2f890b9a132d52aed35e6efe29))

## [0.12.1](https://github.com/bcit-tlu/hriv/compare/backup-v0.12.0...backup-v0.12.1) (2026-07-17)


### Bug Fixes

* triggering CI build for all components ([#937](https://github.com/bcit-tlu/hriv/issues/937)) ([2f5745a](https://github.com/bcit-tlu/hriv/commit/2f5745a1845399f7cb964cfa73999483d1f7624b))

## [0.12.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.11.0...backup-v0.12.0) (2026-07-14)


### Features

* **observability:** add restore and build telemetry ([#925](https://github.com/bcit-tlu/hriv/issues/925)) ([6197188](https://github.com/bcit-tlu/hriv/commit/619718896b39f64d97992bc5ae4c85616faecbc2))

## [0.11.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.10.0...backup-v0.11.0) (2026-07-14)


### Features

* **observability:** split backup and archive telemetry ([#922](https://github.com/bcit-tlu/hriv/issues/922)) ([98e2d49](https://github.com/bcit-tlu/hriv/commit/98e2d4932688182a804fe0875984481645b0030b))

## [0.10.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.9.0...backup-v0.10.0) (2026-07-07)


### Features

* **admin:** per-file restore from backup snapshots via Admin UI ([#828](https://github.com/bcit-tlu/hriv/issues/828)) ([dc047ae](https://github.com/bcit-tlu/hriv/commit/dc047aeb7f62b827bc03febf342d604d9348c742))

## [0.9.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.8.0...backup-v0.9.0) (2026-07-06)


### Features

* **backup:** last-success heartbeat, status command, and operator DR runbook ([#822](https://github.com/bcit-tlu/hriv/issues/822)) ([36bc2d0](https://github.com/bcit-tlu/hriv/commit/36bc2d0c0e8018807662134f1846ed465b20b76c))

## [0.8.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.7.0...backup-v0.8.0) (2026-06-30)


### Features

* **backup:** add BACKUP_MODE for production tile exclusion ([#753](https://github.com/bcit-tlu/hriv/issues/753)) ([1ae8897](https://github.com/bcit-tlu/hriv/commit/1ae8897b304e642bad027aa03931594d5ffac66e))


### Documentation

* publish production backup and disaster recovery strategy ([#755](https://github.com/bcit-tlu/hriv/issues/755)) ([c89a210](https://github.com/bcit-tlu/hriv/commit/c89a21035f40ba51a2c8088386035ddd745445ba))

## [0.7.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.6.1...backup-v0.7.0) (2026-06-23)


### Features

* **charts:** split source image and tile pvcs ([#739](https://github.com/bcit-tlu/hriv/issues/739)) ([a29bf53](https://github.com/bcit-tlu/hriv/commit/a29bf53fbc212fd5ca1358328aa7788911ecf4b1))

## [0.6.1](https://github.com/bcit-tlu/hriv/compare/backup-v0.6.0...backup-v0.6.1) (2026-05-18)

### Bug Fixes

- **backup:** correct stale S3 reference in run_backup docstring ([#412](https://github.com/bcit-tlu/hriv/issues/412)) ([fa20c91](https://github.com/bcit-tlu/hriv/commit/fa20c910732df1602e830363a9f8ce3a40b3f05c))

## [0.6.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.5.0...backup-v0.6.0) (2026-05-09)

### Features

- add automated maintenance mode for backup restores ([#285](https://github.com/bcit-tlu/hriv/issues/285)) ([98f2d67](https://github.com/bcit-tlu/hriv/commit/98f2d67fbf61ad7cd2f63ae69f03b0484654c71f))

## [0.5.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.4.0...backup-v0.5.0) (2026-04-23)

### Features

- **backup:** add OpenTelemetry instrumentation ([#212](https://github.com/bcit-tlu/hriv/issues/212)) ([24c50a0](https://github.com/bcit-tlu/hriv/commit/24c50a02404d2c9709d1283359dae033c1ee7030))

## [0.4.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.3.1...backup-v0.4.0) (2026-04-22)

### Features

- **version:** split build-identity from display-identity; inject APP_VERSION via Helm ([#197](https://github.com/bcit-tlu/hriv/issues/197)) ([c20730a](https://github.com/bcit-tlu/hriv/commit/c20730adf04497bd52f599e7476b01003c9f937f))

## [0.3.1](https://github.com/bcit-tlu/hriv/compare/backup-v0.3.0...backup-v0.3.1) (2026-04-21)

### Bug Fixes

- **release:** switch to language-specific release types ([#179](https://github.com/bcit-tlu/hriv/issues/179)) ([1ebba10](https://github.com/bcit-tlu/hriv/commit/1ebba106d1ed743087aea2f0f7a3b9905f07af81))

## [0.3.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.2.0...backup-v0.3.0) (2026-04-21)

### Features

- gate footer versions to admins and surface per-component versions ([#149](https://github.com/bcit-tlu/hriv/issues/149)) ([#150](https://github.com/bcit-tlu/hriv/issues/150)) ([b3447dd](https://github.com/bcit-tlu/hriv/commit/b3447dd997a419485b17804b8823d0b0d3c06fda))

## [0.2.0](https://github.com/bcit-tlu/hriv/compare/backup-v0.1.0...backup-v0.2.0) (2026-04-15)

### Features

- add disaster recovery backup service ([1233bc4](https://github.com/bcit-tlu/hriv/commit/1233bc420ab1dca51d941079c1374d27f0ec58ea))
- **ci:** switch to per-component Release Please packages for independent versioning ([de8ff81](https://github.com/bcit-tlu/hriv/commit/de8ff8108da1d4a8af08cc4017de251435d700ba))
- replace S3 with Azure Blob Storage for backup service ([e122462](https://github.com/bcit-tlu/hriv/commit/e122462d8c6c4af86e95e157966e136c69cf91dc))

### Bug Fixes

- add local retention enforcement and include filesystem checksums in manifest ([bcfad00](https://github.com/bcit-tlu/hriv/commit/bcfad009add1ee419a2382013b5664e1843b91e8))
- add ON_ERROR_STOP to psql restore to catch SQL errors ([c20ec79](https://github.com/bcit-tlu/hriv/commit/c20ec7960723519537da9bd1869eee7c008669c8))
- address review findings - tarfile filter, pg16 client, remove unused import, stream filesystem data ([7e02e7a](https://github.com/bcit-tlu/hriv/commit/7e02e7afb9b11e7ae8ba997ed02a0adb6a2de03a))
- make backup glob patterns match both old corgi-backup-_ and new hriv-backup-_ archives ([394bf53](https://github.com/bcit-tlu/hriv/commit/394bf534b287419fb85fa494e29d8dc2fc2bb07e))
- sort mixed-prefix backup archives by timestamp, not filename ([e4d8a94](https://github.com/bcit-tlu/hriv/commit/e4d8a94ce0d59f91a6b0ed01ed0536d68286a917))
- use default Trixie postgresql-client (PG 17, backward-compatible with PG 16 server) ([60fa284](https://github.com/bcit-tlu/hriv/commit/60fa284ffbedd6cee44f03aeabeabc175920f2cb))
- use python:3.13-slim-bookworm + postgresql-client-16 to match PG 16 server ([af13808](https://github.com/bcit-tlu/hriv/commit/af138082ecb2edd6b808eeacc9b1f14e3706d7ac))
