# Changelog

## [4.3.0](https://github.com/bcit-tlu/hriv/compare/backend-v4.2.0...backend-v4.3.0) (2026-12-18)


### Features

* move linked originals without rebuilding collections ([#2171](https://github.com/bcit-tlu/hriv/issues/2171)) ([84d97d5](https://github.com/bcit-tlu/hriv/commit/84d97d53d39aa84e9e39322b966550a3aaf03f5e))

## [4.2.0](https://github.com/bcit-tlu/hriv/compare/backend-v4.1.0...backend-v4.2.0) (2026-12-17)


### Features

* allow standalone cover uploads for Browse categories and collections ([#2167](https://github.com/bcit-tlu/hriv/issues/2167)) ([396b62c](https://github.com/bcit-tlu/hriv/commit/396b62c6359f887d3aeaa0c10bb75d0f0156666a))

## [4.1.0](https://github.com/bcit-tlu/hriv/compare/backend-v4.0.0...backend-v4.1.0) (2026-12-16)


### Features

* **backend:** enforce Personal and Course collection rules behind a rollout flag ([#2159](https://github.com/bcit-tlu/hriv/issues/2159)) ([0a2394a](https://github.com/bcit-tlu/hriv/commit/0a2394a3b473f1a37676969dcb254db87a275291))
* **collections:** align Course visibility with categories and link directly to collections ([#2165](https://github.com/bcit-tlu/hriv/issues/2165)) ([625d23e](https://github.com/bcit-tlu/hriv/commit/625d23e7af953008f7e641ab19ae5192e28a62e2))
* **frontend:** dedicate the app-bar gallery to Personal Collections ([#2162](https://github.com/bcit-tlu/hriv/issues/2162)) ([4396022](https://github.com/bcit-tlu/hriv/commit/43960221e135619c499b357b4af883f0a6c04c4e))

## [4.0.0](https://github.com/bcit-tlu/hriv/compare/backend-v3.0.0...backend-v4.0.0) (2026-12-13)


### ⚠ BREAKING CHANGES

* **collections:** remove the ACCESS_LEVELS_ENABLED rollout flag ([#2134](https://github.com/bcit-tlu/hriv/issues/2134))

### Features

* **collections:** remove the ACCESS_LEVELS_ENABLED rollout flag ([#2134](https://github.com/bcit-tlu/hriv/issues/2134)) ([6ffb487](https://github.com/bcit-tlu/hriv/commit/6ffb487cded069ffabcc061aa235ea021ead6e8a))

## [3.0.0](https://github.com/bcit-tlu/hriv/compare/backend-v2.2.0...backend-v3.0.0) (2026-12-13)


### ⚠ BREAKING CHANGES

* **collections:** remove collection-homes rollout flags ([#2128](https://github.com/bcit-tlu/hriv/issues/2128))

### Features

* **collections:** remove collection-homes rollout flags ([#2128](https://github.com/bcit-tlu/hriv/issues/2128)) ([e68a405](https://github.com/bcit-tlu/hriv/commit/e68a4059d227520385b8f582c0cee9572ffc4e95))

## [2.2.0](https://github.com/bcit-tlu/hriv/compare/backend-v2.1.0...backend-v2.2.0) (2026-12-13)


### Features

* **backend:** browse, counts, covers, tile-order, graph and location for homed images ([#2095](https://github.com/bcit-tlu/hriv/issues/2095)) ([#2118](https://github.com/bcit-tlu/hriv/issues/2118)) ([ee17aa2](https://github.com/bcit-tlu/hriv/commit/ee17aa2db4cf73095cfe164c24560357aa0660c6))
* **backend:** collection-home destinations for upload, import, move and bulk edit ([#2094](https://github.com/bcit-tlu/hriv/issues/2094)) ([#2116](https://github.com/bcit-tlu/hriv/issues/2116)) ([b388aa2](https://github.com/bcit-tlu/hriv/commit/b388aa23f303386bfe3876ac0015a835116e302b))
* **backend:** delete-to-recycle-bin for collections and category/collection conversions ([#2096](https://github.com/bcit-tlu/hriv/issues/2096)) ([#2119](https://github.com/bcit-tlu/hriv/issues/2119)) ([65bab0b](https://github.com/bcit-tlu/hriv/commit/65bab0b741aa683e547d5bd6a8cf80ab8fc56d56))
* drop the recycle_bin compat key and SPA capability check ([#2112](https://github.com/bcit-tlu/hriv/issues/2112)) ([#2113](https://github.com/bcit-tlu/hriv/issues/2113)) ([34a133e](https://github.com/bcit-tlu/hriv/commit/34a133e92c946b05e311104311fe3e56ad9e64f2))
* one-category duplicates report with one-step absorb ([#2103](https://github.com/bcit-tlu/hriv/issues/2103)) ([#2127](https://github.com/bcit-tlu/hriv/issues/2127)) ([117b6cb](https://github.com/bcit-tlu/hriv/commit/117b6cb8af0a0195002426f7f212890b3b510e0f))
* ownership continuity on user/program deletion with ownerless admin notice ([#2097](https://github.com/bcit-tlu/hriv/issues/2097)) ([#2120](https://github.com/bcit-tlu/hriv/issues/2120)) ([5730a92](https://github.com/bcit-tlu/hriv/commit/5730a92e385e33895357fb5018e4013051e2f5b1))


### Documentation

* sync remaining docs with [#2056](https://github.com/bcit-tlu/hriv/issues/2056), [#2044](https://github.com/bcit-tlu/hriv/issues/2044), [#2049](https://github.com/bcit-tlu/hriv/issues/2049), [#2070](https://github.com/bcit-tlu/hriv/issues/2070), [#2072](https://github.com/bcit-tlu/hriv/issues/2072), [#2073](https://github.com/bcit-tlu/hriv/issues/2073), [#2076](https://github.com/bcit-tlu/hriv/issues/2076), [#2077](https://github.com/bcit-tlu/hriv/issues/2077), [#2079](https://github.com/bcit-tlu/hriv/issues/2079), [#2083](https://github.com/bcit-tlu/hriv/issues/2083), [#2105](https://github.com/bcit-tlu/hriv/issues/2105)–[#2111](https://github.com/bcit-tlu/hriv/issues/2111) and [#2119](https://github.com/bcit-tlu/hriv/issues/2119) ([#2058](https://github.com/bcit-tlu/hriv/issues/2058)) ([0878a8d](https://github.com/bcit-tlu/hriv/commit/0878a8d84e9de7f87f2de1d70cfe44dab186e9c6))

## [2.1.0](https://github.com/bcit-tlu/hriv/compare/backend-v2.0.1...backend-v2.1.0) (2026-12-10)


### Features

* add an opt-in Uploaded by column to Manage Images ([#2044](https://github.com/bcit-tlu/hriv/issues/2044)) ([713cee4](https://github.com/bcit-tlu/hriv/commit/713cee4b9a171d13c1e7c05b5ea72270513ec4e7))
* add per-user marker_favourites and saved Board pointers ([#2070](https://github.com/bcit-tlu/hriv/issues/2070)) ([5f53722](https://github.com/bcit-tlu/hriv/commit/5f53722156bba0086161c486228c8bef5a0361d8))
* **backend:** collection-homes schema, COLLECTION_HOMES_ENABLED scaffold, export/import ([#2092](https://github.com/bcit-tlu/hriv/issues/2092)) ([#2114](https://github.com/bcit-tlu/hriv/issues/2114)) ([9b664ea](https://github.com/bcit-tlu/hriv/commit/9b664ea3fdb3ebf7b3d5c039314aedf88fb7e061))
* **backend:** deleting a category bins its subtree images ([#2088](https://github.com/bcit-tlu/hriv/issues/2088)) ([#2108](https://github.com/bcit-tlu/hriv/issues/2108)) ([a8777e2](https://github.com/bcit-tlu/hriv/commit/a8777e2361360fdac88177f87d1a915253a35b99))
* **backend:** recycle-bin schema, RECYCLE_BIN_ENABLED scaffold, export/import ([#2085](https://github.com/bcit-tlu/hriv/issues/2085)) ([#2105](https://github.com/bcit-tlu/hriv/issues/2105)) ([0d6afe4](https://github.com/bcit-tlu/hriv/commit/0d6afe43033a43ef09fd8089e6f36f065bcd1fbe))
* **backend:** share one image-access helper across every image path ([#2115](https://github.com/bcit-tlu/hriv/issues/2115)) ([b635a5a](https://github.com/bcit-tlu/hriv/commit/b635a5a8b830eb34d3cf09156c2f1a05b300f4d4))
* **backend:** soft delete + admin recycle-bin API (list, restore, purge) ([#2087](https://github.com/bcit-tlu/hriv/issues/2087)) ([#2107](https://github.com/bcit-tlu/hriv/issues/2107)) ([f21a54a](https://github.com/bcit-tlu/hriv/commit/f21a54a48ef2193a6a482d6c9fa712fe29698eec))
* **backend:** treat recycle-bin images as missing on every read/write path ([#2086](https://github.com/bcit-tlu/hriv/issues/2086)) ([#2106](https://github.com/bcit-tlu/hriv/issues/2106)) ([121b22d](https://github.com/bcit-tlu/hriv/commit/121b22dea5e41c243595ea1a1340625cb1c300e9))
* enable the recycle bin everywhere and remove the flag ([#2090](https://github.com/bcit-tlu/hriv/issues/2090)) ([#2111](https://github.com/bcit-tlu/hriv/issues/2111)) ([5f54355](https://github.com/bcit-tlu/hriv/commit/5f54355166e6a750abd7d161311f74c7d34ca6cf))
* **frontend:** recently deleted admin view + soft-delete confirmations ([#2089](https://github.com/bcit-tlu/hriv/issues/2089)) ([#2109](https://github.com/bcit-tlu/hriv/issues/2109)) ([c3c499f](https://github.com/bcit-tlu/hriv/commit/c3c499f4aea140d1723260ece859553de0920b21))
* **frontend:** rework sequence viewer furniture into persisted drawers ([#2048](https://github.com/bcit-tlu/hriv/issues/2048)) ([14e6b1c](https://github.com/bcit-tlu/hriv/commit/14e6b1c9894bd1b8f77118d9a7117688e776bb85))
* per-image marker drawer order and Board dialog member reorder ([#2056](https://github.com/bcit-tlu/hriv/issues/2056)) ([dad9a7a](https://github.com/bcit-tlu/hriv/commit/dad9a7a2919e2db0e0ef92c9376a0746604d13e6))

## [2.0.1](https://github.com/bcit-tlu/hriv/compare/backend-v2.0.0...backend-v2.0.1) (2026-12-01)


### Bug Fixes

* report frontend and synthetic build commits ([#2035](https://github.com/bcit-tlu/hriv/issues/2035)) ([9f17a92](https://github.com/bcit-tlu/hriv/commit/9f17a922f6f6af0f75fb6e3a875dd84b5258a08d))

## [2.0.0](https://github.com/bcit-tlu/hriv/compare/backend-v1.1.0...backend-v2.0.0) (2026-12-01)


### ⚠ BREAKING CHANGES

* split image note into description and instructor note ([#1925](https://github.com/bcit-tlu/hriv/issues/1925))

### Features

* **backend:** access-level write rules and ACCESS_LEVELS_ENABLED scaffold ([#1981](https://github.com/bcit-tlu/hriv/issues/1981)) ([#2014](https://github.com/bcit-tlu/hriv/issues/2014)) ([7c45271](https://github.com/bcit-tlu/hriv/commit/7c452712152695745234366f91c695bc78f97815))
* **backend:** admin opt-in Private access via admin_access=true ([#1984](https://github.com/bcit-tlu/hriv/issues/1984)) ([#2017](https://github.com/bcit-tlu/hriv/issues/2017)) ([2d3debd](https://github.com/bcit-tlu/hriv/commit/2d3debd684ebba92d019b4495d377653bbc68b21))
* **backend:** owners-only Private reads behind ACCESS_LEVELS_ENABLED ([#1983](https://github.com/bcit-tlu/hriv/issues/1983)) ([#2015](https://github.com/bcit-tlu/hriv/issues/2015)) ([81825d9](https://github.com/bcit-tlu/hriv/commit/81825d93272f260dd7bf0addae8f5482487cc0eb))
* **backend:** show seen counts on Everyone announcements ([#1991](https://github.com/bcit-tlu/hriv/issues/1991)) ([7207300](https://github.com/bcit-tlu/hriv/commit/720730007b86656d16f1d4ea905520e895186309))
* **backend:** unified access levels schema and data migration ([#1980](https://github.com/bcit-tlu/hriv/issues/1980)) ([#2011](https://github.com/bcit-tlu/hriv/issues/2011)) ([cf87588](https://github.com/bcit-tlu/hriv/commit/cf87588022bacae9c67bf1afa784c145b4b23a85))
* shared AccessCue component for collection and Board tiles/lists ([#2010](https://github.com/bcit-tlu/hriv/issues/2010)) ([fe0eeec](https://github.com/bcit-tlu/hriv/commit/fe0eeecdbf35baf8d61969c7391b831e36c64adf))
* split image note into description and instructor note ([#1925](https://github.com/bcit-tlu/hriv/issues/1925)) ([e3aec68](https://github.com/bcit-tlu/hriv/commit/e3aec685f61a645cce315cc4b3fe8dc4910b8c09))


### Bug Fixes

* **backend:** accept deprecated note alias for image description ([#2032](https://github.com/bcit-tlu/hriv/issues/2032)) ([a7e6dbd](https://github.com/bcit-tlu/hriv/commit/a7e6dbd1a0aea23322ebd45812385dcce02e0fbb))
* **backend:** remove the broken legacy bulk_import_task worker path ([#1998](https://github.com/bcit-tlu/hriv/issues/1998)) ([911860f](https://github.com/bcit-tlu/hriv/commit/911860f369203fc63500994ebc4b5194a6d6661d))
* show component versions in About for every role ([#1990](https://github.com/bcit-tlu/hriv/issues/1990)) ([e08a9a4](https://github.com/bcit-tlu/hriv/commit/e08a9a4254785987d3f46eb290cf82e38d40772b))

## [1.1.0](https://github.com/bcit-tlu/hriv/compare/backend-v1.0.0...backend-v1.1.0) (2026-11-20)


### Features

* **announcements:** show pinned posts in full and require an expiry ([#1955](https://github.com/bcit-tlu/hriv/issues/1955)) ([dc3c99a](https://github.com/bcit-tlu/hriv/commit/dc3c99aa155564690e63b0b02ca626046162e596))

## [1.0.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.70.1...backend-v1.0.0) (2026-11-19)


### ⚠ BREAKING CHANGES

* rename inuksuk to marker app-wide ([#1941](https://github.com/bcit-tlu/hriv/issues/1941))

### Features

* **boards:** redesign overview and Board dialog ([#1916](https://github.com/bcit-tlu/hriv/issues/1916)) ([e6bd961](https://github.com/bcit-tlu/hriv/commit/e6bd96119adf4a9b374485c7d38689ef7e248712))
* **boards:** restyle tiles, surface filter chips, marker column chooser ([#1952](https://github.com/bcit-tlu/hriv/issues/1952)) ([d8001db](https://github.com/bcit-tlu/hriv/commit/d8001dbd5384dd7c20b5e81526bd1cf0e01d351e))
* **collections:** add collection image slots and Inuksuk seeding ([#1910](https://github.com/bcit-tlu/hriv/issues/1910)) ([51c6e2a](https://github.com/bcit-tlu/hriv/commit/51c6e2a38d317db6f918117e847f742281104c20))
* **inuksuks:** add Board and Inuksuk read API with authorization ([#1904](https://github.com/bcit-tlu/hriv/issues/1904)) ([ebf3421](https://github.com/bcit-tlu/hriv/commit/ebf34211e1c58fd51e9346c4934e0692b3e3a524))
* **inuksuks:** add Board, Section and Inuksuk write API ([#1905](https://github.com/bcit-tlu/hriv/issues/1905)) ([8dcdab2](https://github.com/bcit-tlu/hriv/commit/8dcdab20906d35468055c0b17297542a9409c5c7))
* **inuksuks:** add Boards and Inuksuks page ([#1909](https://github.com/bcit-tlu/hriv/issues/1909)) ([3cebbbc](https://github.com/bcit-tlu/hriv/commit/3cebbbcf0c6703b2c5b35c83d85503435d9513ab))
* **inuksuks:** add DZI region crop thumbnails ([#1903](https://github.com/bcit-tlu/hriv/issues/1903)) ([011dd28](https://github.com/bcit-tlu/hriv/commit/011dd28c4989398d60813a5355bda0c0f85c5ab8))
* **inuksuks:** add search, archive round-trip and docs close-out ([#1912](https://github.com/bcit-tlu/hriv/issues/1912)) ([1a6940a](https://github.com/bcit-tlu/hriv/commit/1a6940ab0e0a606c12e29bcf838bd4c1898a43f3))
* **inuksuks:** build collections from Boards and support multi-slot viewers ([#1911](https://github.com/bcit-tlu/hriv/issues/1911)) ([5b58e11](https://github.com/bcit-tlu/hriv/commit/5b58e117a573f81b421eeac9e0756339e0d74b76))
* **inuksuks:** schema, models and INUKSUKS_ENABLED flag ([#1901](https://github.com/bcit-tlu/hriv/issues/1901)) ([cedece4](https://github.com/bcit-tlu/hriv/commit/cedece47790f248d60dacbf5dfd41377a9ec673d))


### Bug Fixes

* **collections:** eager-load members after collection writes ([#1914](https://github.com/bcit-tlu/hriv/issues/1914)) ([b7e7618](https://github.com/bcit-tlu/hriv/commit/b7e7618f3ed971f29e12d88aee2ef52ee47274d2))


### Code Refactoring

* rename inuksuk to marker app-wide ([#1941](https://github.com/bcit-tlu/hriv/issues/1941)) ([0d48398](https://github.com/bcit-tlu/hriv/commit/0d48398ff4216bc77a88ee4089a0bb8441ee3661))

## [0.70.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.70.0...backend-v0.70.1) (2026-11-13)


### Bug Fixes

* **announcements:** render banner bodies as markdown like the cards ([#1898](https://github.com/bcit-tlu/hriv/issues/1898)) ([687b337](https://github.com/bcit-tlu/hriv/commit/687b33784dee9aec9df9b6b2581f35068930767b))

## [0.70.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.69.0...backend-v0.70.0) (2026-11-13)


### Features

* **counting:** derive mpp from approved measurement scale ([#1868](https://github.com/bcit-tlu/hriv/issues/1868)) ([#1873](https://github.com/bcit-tlu/hriv/issues/1873)) ([ea421f6](https://github.com/bcit-tlu/hriv/commit/ea421f6701be81745d524a6f5ad2cb5d1e0eebc0))
* **counting:** preprocessing + per-image detection_params ([#1888](https://github.com/bcit-tlu/hriv/issues/1888)) ([d3ed433](https://github.com/bcit-tlu/hriv/commit/d3ed4337e6ae7c9a601c0c1a1e19d9d308abb7a1))
* **measurement:** detection preview endpoint + finding params PATCH ([#1884](https://github.com/bcit-tlu/hriv/issues/1884)) ([4b100d4](https://github.com/bcit-tlu/hriv/commit/4b100d46f509681821ce6a42cad4e17f1351421b))
* **measurement:** inspect-and-tune OSD dialog on the review page ([#1890](https://github.com/bcit-tlu/hriv/issues/1890)) ([42b6d2a](https://github.com/bcit-tlu/hriv/commit/42b6d2ac53bd4203ab286a962a74019360928c44))
* **measurement:** live outline overlay + count chip in tune dialog ([#1872](https://github.com/bcit-tlu/hriv/issues/1872)) ([#1895](https://github.com/bcit-tlu/hriv/issues/1895)) ([8125841](https://github.com/bcit-tlu/hriv/commit/8125841b92e40f5f9e26656a79a47180e03f5299))
* **measurement:** parametrize RBC detector + finding params ([#1866](https://github.com/bcit-tlu/hriv/issues/1866)) ([#1874](https://github.com/bcit-tlu/hriv/issues/1874)) ([2760e02](https://github.com/bcit-tlu/hriv/commit/2760e0201fb9778765a0d074effc842604200e7e))
* **measurement:** promote detection_params to image metadata ([#1883](https://github.com/bcit-tlu/hriv/issues/1883)) ([08ce91a](https://github.com/bcit-tlu/hriv/commit/08ce91aa00ec12322cb8f16d7faf15db9f2d9109))

## [0.69.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.68.0...backend-v0.69.0) (2026-11-11)


### Features

* announcement banner policy, Home notices shelf, login broadcast and legacy changelog cleanup ([#1846](https://github.com/bcit-tlu/hriv/issues/1846)) ([5bc78c6](https://github.com/bcit-tlu/hriv/commit/5bc78c66e02a565eb8d1d96401b34b6b45a74176))
* announcements composer and stream follow-ups (kind first, role audiences, MUI X pickers, one list) ([#1849](https://github.com/bcit-tlu/hriv/issues/1849)) ([2b86492](https://github.com/bcit-tlu/hriv/commit/2b86492c203e4c0636a79088014e5c4ae5d0b004))
* **backend:** add /api/announcements router with inbox/mine, seen-state and reactions ([#1842](https://github.com/bcit-tlu/hriv/issues/1842)) ([cbb9950](https://github.com/bcit-tlu/hriv/commit/cbb9950587b20919c7b24d64ffa2433cf633eb57))
* **backend:** announcement media upload and token-scoped serving ([#1843](https://github.com/bcit-tlu/hriv/issues/1843)) ([2f24f47](https://github.com/bcit-tlu/hriv/commit/2f24f47a1e123422da8c0e4556670b16efa1ce23))
* **backend:** rework announcements schema and fold changelog into it ([#1840](https://github.com/bcit-tlu/hriv/issues/1840)) ([077b9bb](https://github.com/bcit-tlu/hriv/commit/077b9bb86c43e2d9e1e589fd5ad022138f9a694c))


### Bug Fixes

* **announcements:** poll-driven reflow, kind accents, bordered cards/banner with reactions, range chips, local links ([#1850](https://github.com/bcit-tlu/hriv/issues/1850)) ([e47ed19](https://github.com/bcit-tlu/hriv/commit/e47ed19d89c080747c25e33934e83b257abaa6d9))
* **announcements:** seen-state 500, one reaction per reader, dot bell badge, page-only reactions, draft wash ([#1851](https://github.com/bcit-tlu/hriv/issues/1851)) ([5af1166](https://github.com/bcit-tlu/hriv/commit/5af116622950484771e08d61b567a6cff895f586))
* **tiles:** reject dot-segment tile paths so the validated path is the served path ([#1828](https://github.com/bcit-tlu/hriv/issues/1828)) ([81aeeb6](https://github.com/bcit-tlu/hriv/commit/81aeeb6761fe5cb039389e834066d4863cb9e0d8))


### Documentation

* fix README table padding so prettier check passes ([#1839](https://github.com/bcit-tlu/hriv/issues/1839)) ([409c234](https://github.com/bcit-tlu/hriv/commit/409c234b4eb3c4449fa4d2c51360428c0fb750a9))

## [0.68.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.67.0...backend-v0.68.0) (2026-11-09)


### Features

* authoritative existing scales, approval guard and scan progress for Measurement review ([#1742](https://github.com/bcit-tlu/hriv/issues/1742)) ([fdc5917](https://github.com/bcit-tlu/hriv/commit/fdc59173b887572b2c2c1bb3641c6c75c6387acc))
* **auth:** password-setup link minting and public redeem endpoint ([#1787](https://github.com/bcit-tlu/hriv/issues/1787)) ([616fcd2](https://github.com/bcit-tlu/hriv/commit/616fcd2d83c2cbb73e2311c49afacbf1f08a7c3d))
* **auth:** self-service change-password and must_change_password enforcement ([#1789](https://github.com/bcit-tlu/hriv/issues/1789)) ([6e9e8a4](https://github.com/bcit-tlu/hriv/commit/6e9e8a40c056777f3f10bcfb6d5e23730e7d5a44))
* **backend:** collections graph endpoints ([#1632](https://github.com/bcit-tlu/hriv/issues/1632)) ([84686a3](https://github.com/bcit-tlu/hriv/commit/84686a3f55c48ff84d198795ef076bb623bf9305))
* **backend:** collections graph order=3 category nodes ([#1634](https://github.com/bcit-tlu/hriv/issues/1634)) ([4bcf091](https://github.com/bcit-tlu/hriv/commit/4bcf091b76a7d5ca795eb3f61a438d41aa1aff34))
* **backend:** counting-worker image, Helm deployment and CI ([#1718](https://github.com/bcit-tlu/hriv/issues/1718)) ([a713d20](https://github.com/bcit-tlu/hriv/commit/a713d20c92169ba47328a52a5fb9bd5c9b0c5b3b))
* **backend:** ephemeral object-count job API with DZI region stitching ([#1709](https://github.com/bcit-tlu/hriv/issues/1709)) ([d0917fc](https://github.com/bcit-tlu/hriv/commit/d0917fcfdb9bb18920a64f7b21f41b43a1bd3597))
* **backend:** fill counting observability gaps ([#1754](https://github.com/bcit-tlu/hriv/issues/1754)) ([b57b9e7](https://github.com/bcit-tlu/hriv/commit/b57b9e7897182f35f265d009aba368fb6014b0c5))
* **backend:** make bulk imports resumable across API restarts ([#1173](https://github.com/bcit-tlu/hriv/issues/1173)) ([#1816](https://github.com/bcit-tlu/hriv/issues/1816)) ([8b4d6c7](https://github.com/bcit-tlu/hriv/commit/8b4d6c7ff6b45497e3b1ecbf2c6b6d06b4bbf7b9))
* **backend:** measurement review findings with RBC scale detector ([#1720](https://github.com/bcit-tlu/hriv/issues/1720)) ([64b33fb](https://github.com/bcit-tlu/hriv/commit/64b33fbb7f87c51e55867f312d7e412b6c6276b7))
* **backend:** object-counting metrics, traces and queue gauges ([#1724](https://github.com/bcit-tlu/hriv/issues/1724)) ([29ae249](https://github.com/bcit-tlu/hriv/commit/29ae2492e794592ca41255ac649a1b52117fbee3))
* **backend:** real counting worker pipeline with InstanSeg nuclei and classical cells ([#1717](https://github.com/bcit-tlu/hriv/issues/1717)) ([df42267](https://github.com/bcit-tlu/hriv/commit/df422676f4992b6cf0bc67d71e9086d58e9d1945))
* **collections:** defer student access behind COLLECTIONS_STUDENT_ACCESS ([#1776](https://github.com/bcit-tlu/hriv/issues/1776)) ([62e2ed7](https://github.com/bcit-tlu/hriv/commit/62e2ed773d8a113805a831dd9b6bd4bcaabc0fdd))
* **collections:** mark student-curated collections across views ([#1698](https://github.com/bcit-tlu/hriv/issues/1698)) ([32ec6a8](https://github.com/bcit-tlu/hriv/commit/32ec6a87706404179591066d3e30fd339cde7f01))
* **counting:** lab-burst load test results, capacity sizing and cleared-job metric fix ([#1739](https://github.com/bcit-tlu/hriv/issues/1739)) ([bd91422](https://github.com/bcit-tlu/hriv/commit/bd91422fb6f9bd5f19d0dd4e3e071de6c5bcdcd5))
* **frontend:** Manage → Measurement review page ([#1725](https://github.com/bcit-tlu/hriv/issues/1725)) ([e7212b8](https://github.com/bcit-tlu/hriv/commit/e7212b80ffd0af629c8cfe2ca654cf17908b0121))
* **frontend:** move image metadata into an "Image information" accordion ([#1622](https://github.com/bcit-tlu/hriv/issues/1622)) ([c5627a4](https://github.com/bcit-tlu/hriv/commit/c5627a4941d57280a995ff375e9c495cf3cbeac4))
* **measurements:** add Actions menu, Category column/filter and sortable columns to Measurement review ([#1801](https://github.com/bcit-tlu/hriv/issues/1801)) ([d96d02a](https://github.com/bcit-tlu/hriv/commit/d96d02a2e96efc9dda68132c7270d4c16a611a57))
* **measurements:** editable objective across Measurement review, Edit image, details and Manage ([#1797](https://github.com/bcit-tlu/hriv/issues/1797)) ([2df3bcc](https://github.com/bcit-tlu/hriv/commit/2df3bccda38210a21d30d26927b4d86c69244aea))
* **measurements:** reversible review, re-scan, and whole-library scans ([#1777](https://github.com/bcit-tlu/hriv/issues/1777)) ([d33e829](https://github.com/bcit-tlu/hriv/commit/d33e829ba4a99eee615f719fc8c3c05b9e3e5dac))
* **measurements:** scan new and replaced images after processing ([#1788](https://github.com/bcit-tlu/hriv/issues/1788)) ([520f8fa](https://github.com/bcit-tlu/hriv/commit/520f8faaf38bc20864ca8ac1866d0e0151ab4068))
* **observability:** record OpenSeadragon viewer-open failure messages ([#1673](https://github.com/bcit-tlu/hriv/issues/1673)) ([a1125db](https://github.com/bcit-tlu/hriv/commit/a1125dbbaaa0f7f3d9104eed28cae9d8d6035a69))
* **ops:** add purge script + runbook for orphaned failed source images ([#1694](https://github.com/bcit-tlu/hriv/issues/1694)) ([6723c2a](https://github.com/bcit-tlu/hriv/commit/6723c2a7159c55af59306078e7977c4647fccb58))
* revision-based ETag/304 for GET /api/collections ([#1654](https://github.com/bcit-tlu/hriv/issues/1654)) ([79550b6](https://github.com/bcit-tlu/hriv/commit/79550b62a2d39a757623f1f310112bff1e7ef0bf))
* scale unit picker shared by Measurement review and Edit image ([#1741](https://github.com/bcit-tlu/hriv/issues/1741)) ([1cae492](https://github.com/bcit-tlu/hriv/commit/1cae492f5fc43fa5c491f60af47ee05c676dc963))
* server-side search, sort and paging for GET /api/collections ([#1650](https://github.com/bcit-tlu/hriv/issues/1650)) ([dba702b](https://github.com/bcit-tlu/hriv/commit/dba702b2c5b3ec43e22f60c9822ebb577a4a09ba))
* **users:** user auth-state schema and UserOut credential flags ([#1786](https://github.com/bcit-tlu/hriv/issues/1786)) ([41c03b7](https://github.com/bcit-tlu/hriv/commit/41c03b77ecb269de594376477e5b8f6a7bc0ab2a))


### Bug Fixes

* **auth:** clear local password when an account is linked to SSO ([#1808](https://github.com/bcit-tlu/hriv/issues/1808)) ([96067d0](https://github.com/bcit-tlu/hriv/commit/96067d02059c51f575951c5b525faff0744bcef7))
* **backend:** bound backup metrics render and scope archive classification ([#1817](https://github.com/bcit-tlu/hriv/issues/1817)) ([cda30f5](https://github.com/bcit-tlu/hriv/commit/cda30f5c4ffb101dff783cd8767f08925478ddbc))
* **backend:** include measurement findings in database export/import ([#1723](https://github.com/bcit-tlu/hriv/issues/1723)) ([0f942e5](https://github.com/bcit-tlu/hriv/commit/0f942e5b652bc3568ac1e1a30906e34ad48bde2e))
* **backend:** read database export from one REPEATABLE READ snapshot ([#1740](https://github.com/bcit-tlu/hriv/issues/1740)) ([7e21b9e](https://github.com/bcit-tlu/hriv/commit/7e21b9e92211fcb6638d57b2c7a1d7fcd0f1b859))
* **backend:** require 10 cells in the RBC size window before proposing a scale ([#1727](https://github.com/bcit-tlu/hriv/issues/1727)) ([ca0304e](https://github.com/bcit-tlu/hriv/commit/ca0304e5779be4672489f1156eeb565231b71ffb))
* **counting:** classical pixel budget, orphaned distutils .pth, Cells vs Nuclei help ([#1719](https://github.com/bcit-tlu/hriv/issues/1719)) ([2421ba4](https://github.com/bcit-tlu/hriv/commit/2421ba41166094fe7adef2c76dfe11adf89651c8))
* **counting:** stop the level rule over-coarsening dense fields ([#1728](https://github.com/bcit-tlu/hriv/issues/1728)) ([b1335a1](https://github.com/bcit-tlu/hriv/commit/b1335a14d375717d89550e839c38aa28818a413c))
* **ops:** run purge script find/apply in a single event loop ([#1695](https://github.com/bcit-tlu/hriv/issues/1695)) ([195b805](https://github.com/bcit-tlu/hriv/commit/195b8057f65d27769e4b36db56f0c017cfe4d265))
* resolve category card covers server-side so students see them ([#1646](https://github.com/bcit-tlu/hriv/issues/1646)) ([50cf478](https://github.com/bcit-tlu/hriv/commit/50cf47843d68d479de22df5122b0a7b8289645f6))
* viewer polish follow-ups and no-op image PATCH 500 ([#1681](https://github.com/bcit-tlu/hriv/issues/1681)) ([bf3cc64](https://github.com/bcit-tlu/hriv/commit/bf3cc64650b0c244c0edad3081ba04a496ef5be0))

## [0.67.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.66.0...backend-v0.67.0) (2026-10-10)


### Features

* add a read-only collection field to the image viewer metadata area ([#1603](https://github.com/bcit-tlu/hriv/issues/1603)) ([fb1accd](https://github.com/bcit-tlu/hriv/commit/fb1accda530dfc42ce58b6344a3052dd88e5f2cd))

## [0.66.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.65.0...backend-v0.66.0) (2026-10-09)


### Features

* **collections:** blank cover option, footer-attached drawer, picker fixes ([#1600](https://github.com/bcit-tlu/hriv/issues/1600)) ([03dc2b8](https://github.com/bcit-tlu/hriv/commit/03dc2b85cede45d76d7595fa1373ef4a0a73c855))
* **collections:** browse tile parity — edit pencil, cover picker, add flow ([#1596](https://github.com/bcit-tlu/hriv/issues/1596)) ([e6fe114](https://github.com/bcit-tlu/hriv/commit/e6fe11406aa29f24ae0ff3041cffab3bd91009db))
* **collections:** bulk edit in the manage table ([#1578](https://github.com/bcit-tlu/hriv/issues/1578)) ([#1580](https://github.com/bcit-tlu/hriv/issues/1580)) ([a50d6ff](https://github.com/bcit-tlu/hriv/commit/a50d6ff68f22129945156c699d0c44dc469f5041))
* **collections:** detail header rework, hidden state, nav menu ([#1559](https://github.com/bcit-tlu/hriv/issues/1559)) ([#1560](https://github.com/bcit-tlu/hriv/issues/1560)) ([ebd803e](https://github.com/bcit-tlu/hriv/commit/ebd803e66f041605556bf9eb1ea41198ff71ed71))
* **collections:** manage-members dialog, edit-dialog filing + hide, hidden greyscale ([#1567](https://github.com/bcit-tlu/hriv/issues/1567)) ([6577def](https://github.com/bcit-tlu/hriv/commit/6577defa3ace74b2d540eb03e62ba1a51de24be1))
* **collections:** multi-owner collections via collection_owners M2M ([#1531](https://github.com/bcit-tlu/hriv/issues/1531)) ([6eae182](https://github.com/bcit-tlu/hriv/commit/6eae182a070d581bb9adfbed645f9460e3134b8f))
* **collections:** My collections home shelf behind COLLECTIONS_HOME_SHELF ([#1591](https://github.com/bcit-tlu/hriv/issues/1591)) ([562c4f2](https://github.com/bcit-tlu/hriv/commit/562c4f207651461ab2709930bdbee8b5ea403884))
* **collections:** require a category on curator create, open new collections, View Collection button ([#1594](https://github.com/bcit-tlu/hriv/issues/1594)) ([83f7cf1](https://github.com/bcit-tlu/hriv/commit/83f7cf189728ec81aecd1c17c66b655b23a4953e))
* **collections:** student caps on collection count and sequence size ([#1589](https://github.com/bcit-tlu/hriv/issues/1589)) ([23a3f9c](https://github.com/bcit-tlu/hriv/commit/23a3f9c69f47435d0d8dbc2a3060e551668aad6a))
* **collections:** unfiled collections leave the Browse home ([#1584](https://github.com/bcit-tlu/hriv/issues/1584)) ([b58ba6a](https://github.com/bcit-tlu/hriv/commit/b58ba6a6701b879be10db6943fe458589927bb6c))

## [0.65.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.64.5...backend-v0.65.0) (2026-10-05)


### Features

* **collections:** file collections into the Browse hierarchy ([#1527](https://github.com/bcit-tlu/hriv/issues/1527)) ([#1535](https://github.com/bcit-tlu/hriv/issues/1535)) ([d6b274d](https://github.com/bcit-tlu/hriv/commit/d6b274d285913292e45384a903acc895c2bfa4ad))
* **collections:** make collections tile-order scope members ([#1528](https://github.com/bcit-tlu/hriv/issues/1528)) ([#1538](https://github.com/bcit-tlu/hriv/issues/1538)) ([2f4cf43](https://github.com/bcit-tlu/hriv/commit/2f4cf43b9fb787ad0486e1e4fe35b449a25fa4d7))
* **collections:** render collections as movable Browse tiles ([#1529](https://github.com/bcit-tlu/hriv/issues/1529)) ([#1539](https://github.com/bcit-tlu/hriv/issues/1539)) ([a8e1a6f](https://github.com/bcit-tlu/hriv/commit/a8e1a6f1910af8d6a5a688943f32ee9cac5d7977))

## [0.64.5](https://github.com/bcit-tlu/hriv/compare/backend-v0.64.4...backend-v0.64.5) (2026-10-04)


### Bug Fixes

* **backend:** cap bulk-import and upload request sizes ([#1432](https://github.com/bcit-tlu/hriv/issues/1432)) ([#1513](https://github.com/bcit-tlu/hriv/issues/1513)) ([e804463](https://github.com/bcit-tlu/hriv/commit/e804463a0a9edaaf0a3f5ab7181baf857d5c0ff5))
* **backend:** extract bulk-import zips on a worker thread ([#1511](https://github.com/bcit-tlu/hriv/issues/1511)) ([828d403](https://github.com/bcit-tlu/hriv/commit/828d4039ac938dee712f933a41ca3de28e5b0c21))
* **backend:** recreate upload spool dir after filesystem import ([#1365](https://github.com/bcit-tlu/hriv/issues/1365)) ([#1515](https://github.com/bcit-tlu/hriv/issues/1515)) ([f8eb4d6](https://github.com/bcit-tlu/hriv/commit/f8eb4d667e8d356d545fe70e8993deff1b63257f))
* **backend:** stage bulk-import zip spool on the source-images PVC ([#1365](https://github.com/bcit-tlu/hriv/issues/1365)) ([#1514](https://github.com/bcit-tlu/hriv/issues/1514)) ([940a191](https://github.com/bcit-tlu/hriv/commit/940a191656c76f9d068716a3e038904e6ac8f6f1))

## [0.64.4](https://github.com/bcit-tlu/hriv/compare/backend-v0.64.3...backend-v0.64.4) (2026-10-04)


### Bug Fixes

* **backend,monitoring:** report synthetic results without a user session ([#1507](https://github.com/bcit-tlu/hriv/issues/1507)) ([9b2ee92](https://github.com/bcit-tlu/hriv/commit/9b2ee92f62d1e2f2e862afd7a3b41dd0295d8f3f))
* **backend:** probe readiness with a fresh NullPool connection ([#1506](https://github.com/bcit-tlu/hriv/issues/1506)) ([3958be2](https://github.com/bcit-tlu/hriv/commit/3958be24e1318bb11417903a6f89f2f37aaf5b6d))

## [0.64.3](https://github.com/bcit-tlu/hriv/compare/backend-v0.64.2...backend-v0.64.3) (2026-10-04)


### Bug Fixes

* **backend:** migrate python-jose to PyJWT to drop ecdsa ([#1504](https://github.com/bcit-tlu/hriv/issues/1504)) ([b6d3609](https://github.com/bcit-tlu/hriv/commit/b6d3609e244859eb5cdc01de7711b2527bb76ae2))

## [0.64.2](https://github.com/bcit-tlu/hriv/compare/backend-v0.64.1...backend-v0.64.2) (2026-09-29)


### Bug Fixes

* **backend:** bump opentelemetry-* to &gt;=0.64b0 and unpin fastapi ([#1472](https://github.com/bcit-tlu/hriv/issues/1472)) ([a6819a0](https://github.com/bcit-tlu/hriv/commit/a6819a0264cb261e66f13a730d3a2b61db03b5c1))
* **backend:** retain unseen collection members on PUT /collections/{id}/images ([#1477](https://github.com/bcit-tlu/hriv/issues/1477)) ([d1e4fd7](https://github.com/bcit-tlu/hriv/commit/d1e4fd7b1250280cb45affe752b89c67831ccec3))
* **backend:** route readiness probe through included-router path ([#1475](https://github.com/bcit-tlu/hriv/issues/1475)) ([1f301a4](https://github.com/bcit-tlu/hriv/commit/1f301a4404397c1f25246b7f76ef63b543ddd621))

## [0.64.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.64.0...backend-v0.64.1) (2026-09-28)


### Bug Fixes

* **backend:** pin fastapi &lt;0.137 to restore routed endpoints under OTel ([#1466](https://github.com/bcit-tlu/hriv/issues/1466)) ([15c0727](https://github.com/bcit-tlu/hriv/commit/15c072745c8c06cf7c456188ac283eb79b2cac2a))

## [0.64.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.63.0...backend-v0.64.0) (2026-09-28)


### Features

* **backend:** add collection ownership transfer + program-delete orphan handling ([#1427](https://github.com/bcit-tlu/hriv/issues/1427)) ([96b9045](https://github.com/bcit-tlu/hriv/commit/96b9045d21481dbd9ee25131646009785b11e40e))
* **backend:** add collections schema, migration and read API ([#1420](https://github.com/bcit-tlu/hriv/issues/1420)) ([ba85178](https://github.com/bcit-tlu/hriv/commit/ba85178f0192717cb0bc39e33638b9c6697cf7e5))
* **backend:** add collections write API ([#1423](https://github.com/bcit-tlu/hriv/issues/1423)) ([2e38b74](https://github.com/bcit-tlu/hriv/commit/2e38b74c8bfc2ea541d5b0dccd63e615719f2c43))
* dark-launch collections behind COLLECTIONS_ENABLED flag ([#1464](https://github.com/bcit-tlu/hriv/issues/1464)) ([a1d661b](https://github.com/bcit-tlu/hriv/commit/a1d661bda5667e9376856b1ef18e5861caa4a305))


### Bug Fixes

* **backend:** resolve client IP at trusted-proxy boundary and add account-scoped login limiter ([#1425](https://github.com/bcit-tlu/hriv/issues/1425)) ([2465336](https://github.com/bcit-tlu/hriv/commit/2465336372c010a9be0b2f2380ace84b966965dc))
* **bulk-import:** bound zip extraction to prevent decompression-bomb DoS ([#1424](https://github.com/bcit-tlu/hriv/issues/1424)) ([4d640c3](https://github.com/bcit-tlu/hriv/commit/4d640c367a71a1c582a3408a2a712c4a1ae2d81d))


### Documentation

* prettier-format domain-model.md ([#1435](https://github.com/bcit-tlu/hriv/issues/1435)) ([1a9fd81](https://github.com/bcit-tlu/hriv/commit/1a9fd810aaad697e9f73d096cbd1c207815fbab7))

## [0.63.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.62.0...backend-v0.63.0) (2026-09-25)


### Features

* **metrics:** expose SQLAlchemy connection pool gauges ([#1370](https://github.com/bcit-tlu/hriv/issues/1370)) ([27951cd](https://github.com/bcit-tlu/hriv/commit/27951cd2c1cf0248f0363b0004be6b97973f4e18))


### Bug Fixes

* **security:** update fixable Python deps and slim backup/restore-validation images ([#1374](https://github.com/bcit-tlu/hriv/issues/1374)) ([899e1fb](https://github.com/bcit-tlu/hriv/commit/899e1fbc2ad6f0c16f6f6444ea1b24e4c432de90))

## [0.62.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.61.4...backend-v0.62.0) (2026-09-24)


### Features

* **backend-chart:** add explicit API database pool and resource profile ([#1364](https://github.com/bcit-tlu/hriv/issues/1364)) ([eb1487d](https://github.com/bcit-tlu/hriv/commit/eb1487dfbb75d7ed4f0c519c51bffda6d23efc97))

## [0.61.4](https://github.com/bcit-tlu/hriv/compare/backend-v0.61.3...backend-v0.61.4) (2026-09-24)


### Bug Fixes

* **backup:** make archive lock uid-agnostic and fail closed on setup errors ([#1359](https://github.com/bcit-tlu/hriv/issues/1359)) ([0c44c32](https://github.com/bcit-tlu/hriv/commit/0c44c32dce1cd0b04ae2360b19f05615373a1b0d))

## [0.61.3](https://github.com/bcit-tlu/hriv/compare/backend-v0.61.2...backend-v0.61.3) (2026-09-23)


### Bug Fixes

* **backend:** heartbeat admin tasks and source images through long checkpoints ([#1355](https://github.com/bcit-tlu/hriv/issues/1355)) ([abaa415](https://github.com/bcit-tlu/hriv/commit/abaa41548bcab33865c5d2cc2ef64ea78b7de763))


### Documentation

* note backupChild pin bump in release flow ([#1336](https://github.com/bcit-tlu/hriv/issues/1336)) ([6410d97](https://github.com/bcit-tlu/hriv/commit/6410d97e2290f98cc563527709b309e253da9922))

## [0.61.2](https://github.com/bcit-tlu/hriv/compare/backend-v0.61.1...backend-v0.61.2) (2026-09-23)


### Documentation

* split AGENTS.md into per-directory rules and modularize testing-hriv skill ([#1349](https://github.com/bcit-tlu/hriv/issues/1349)) ([c472292](https://github.com/bcit-tlu/hriv/commit/c4722924ccb04f03ffd6c2a602e7f74fb23c061e))

## [0.61.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.61.0...backend-v0.61.1) (2026-09-22)


### Bug Fixes

* **upload:** stage uploads and make file cleanup ownership-safe ([#1340](https://github.com/bcit-tlu/hriv/issues/1340)) ([ee72b9b](https://github.com/bcit-tlu/hriv/commit/ee72b9b711e6f045379fc11d964c67190df7411e))

## [0.61.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.60.2...backend-v0.61.0) (2026-09-22)


### Features

* **auth:** add staff role with read-only People access ([#1337](https://github.com/bcit-tlu/hriv/issues/1337)) ([43f1986](https://github.com/bcit-tlu/hriv/commit/43f19862babb91197e43e12cea07fceddb4a3996))


### Bug Fixes

* **rebuild:** harden scale rehearsal safety ([#1331](https://github.com/bcit-tlu/hriv/issues/1331)) ([d192db3](https://github.com/bcit-tlu/hriv/commit/d192db3fff315c364f24311e6f45ae023db0336b))
* **rebuild:** raise measured timeout budget ([#1333](https://github.com/bcit-tlu/hriv/issues/1333)) ([b85eedf](https://github.com/bcit-tlu/hriv/commit/b85eedfdda6802555372d210f045a5cd218e2b8f))

## [0.60.2](https://github.com/bcit-tlu/hriv/compare/backend-v0.60.1...backend-v0.60.2) (2026-09-18)


### Bug Fixes

* preserve successful backup sizes in metrics ([#1329](https://github.com/bcit-tlu/hriv/issues/1329)) ([a2a30b5](https://github.com/bcit-tlu/hriv/commit/a2a30b51e5c627ae35c0236dd4f9077041fe9f8e))

## [0.60.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.60.0...backend-v0.60.1) (2026-09-18)


### Bug Fixes

* report database metrics for production recovery archives ([#1325](https://github.com/bcit-tlu/hriv/issues/1325)) ([31cab2b](https://github.com/bcit-tlu/hriv/commit/31cab2b83776072e3ed01f0b82b9cb8043e4c3d3))

## [0.60.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.59.0...backend-v0.60.0) (2026-09-17)


### Features

* **jobs:** instrument durable tile rebuild and add scale fixture ([#1189](https://github.com/bcit-tlu/hriv/issues/1189)) ([#1318](https://github.com/bcit-tlu/hriv/issues/1318)) ([c6faa86](https://github.com/bcit-tlu/hriv/commit/c6faa869bf6129a3fbbd8d685fa411cfbaafd0d3))

## [0.59.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.58.0...backend-v0.59.0) (2026-09-17)


### Features

* **jobs:** expose durable parallel tile-rebuild controls to admins ([#1310](https://github.com/bcit-tlu/hriv/issues/1310)) ([50a8147](https://github.com/bcit-tlu/hriv/commit/50a8147fb75ff9bf3ba6ad1c0a66ad40a4e4f17a))

## [0.58.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.57.0...backend-v0.58.0) (2026-09-15)


### Features

* add browse-tree 304 metrics and dev re-render counts ([#1301](https://github.com/bcit-tlu/hriv/issues/1301)) ([ada2466](https://github.com/bcit-tlu/hriv/commit/ada24668a6f2a0f4dff989506f5005d8d149f5d9))
* **metrics:** publish hriv_backup_attempt_in_progress gauge ([#1307](https://github.com/bcit-tlu/hriv/issues/1307)) ([4b7241a](https://github.com/bcit-tlu/hriv/commit/4b7241a826728173ab168e30ca8c7cb2511c597e))

## [0.57.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.56.0...backend-v0.57.0) (2026-09-14)


### Features

* emit admin tab page hits for telemetry dashboards ([#1297](https://github.com/bcit-tlu/hriv/issues/1297)) ([5163f82](https://github.com/bcit-tlu/hriv/commit/5163f827a167092f1d9e4975b2cd7764c5a45754))
* instrument guide page hits for telemetry dashboards ([#1294](https://github.com/bcit-tlu/hriv/issues/1294)) ([2a6ae3d](https://github.com/bcit-tlu/hriv/commit/2a6ae3d2d1e62889ba8537a9c7d93f79ba163dc3))

## [0.56.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.55.0...backend-v0.56.0) (2026-09-08)


### Features

* stream coordinated recovery archives ([#1234](https://github.com/bcit-tlu/hriv/issues/1234)) ([7fc893d](https://github.com/bcit-tlu/hriv/commit/7fc893d0447819755b21f7254f62b6021c94580d))


### Bug Fixes

* fence backup recovery targets with archived WAL ([#1239](https://github.com/bcit-tlu/hriv/issues/1239)) ([90c186e](https://github.com/bcit-tlu/hriv/commit/90c186e25f0a180f763bcc84c0f4063f5aad03f0))

## [0.55.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.54.0...backend-v0.55.0) (2026-09-07)


### Features

* **backend:** add durable tile rebuild recovery ([#1225](https://github.com/bcit-tlu/hriv/issues/1225)) ([6e28bc5](https://github.com/bcit-tlu/hriv/commit/6e28bc59475c6e21eeeaa1ff5f7bb4c6923891a7))

## [0.54.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.53.0...backend-v0.54.0) (2026-09-07)


### Features

* **backend:** add durable tile rebuild scheduler ([#1220](https://github.com/bcit-tlu/hriv/issues/1220)) ([4eb58f3](https://github.com/bcit-tlu/hriv/commit/4eb58f3875faa8036ccd7b4d20429d6187309093))

## [0.53.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.52.0...backend-v0.53.0) (2026-09-07)


### Features

* **backend,frontend:** upload actor attribution and deletion telemetry ([#1218](https://github.com/bcit-tlu/hriv/issues/1218)) ([d9e32a7](https://github.com/bcit-tlu/hriv/commit/d9e32a7a9203b3836c2eec792e02cea200e87c19))

## [0.52.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.51.1...backend-v0.52.0) (2026-09-04)


### Features

* **observability:** log image lifecycle names ([#1208](https://github.com/bcit-tlu/hriv/issues/1208)) ([b06410e](https://github.com/bcit-tlu/hriv/commit/b06410ed911cf3c95027991f17ab72b314f94dbe))

## [0.51.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.51.0...backend-v0.51.1) (2026-09-04)


### Bug Fixes

* **backend/charts:** prevent false upload-failure on large multi-GB images ([#1202](https://github.com/bcit-tlu/hriv/issues/1202)) ([79f0c32](https://github.com/bcit-tlu/hriv/commit/79f0c329c25d986a78473129d90f05ed49ce427f))
* **feedback:** report deployed component versions accurately ([#1201](https://github.com/bcit-tlu/hriv/issues/1201)) ([ca51198](https://github.com/bcit-tlu/hriv/commit/ca5119811639d498ff55cbdb0a05d204446113ca))

## [0.51.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.50.1...backend-v0.51.0) (2026-09-02)


### Features

* **backend:** add durable JobItem leases ([#1193](https://github.com/bcit-tlu/hriv/issues/1193)) ([5ba7fa8](https://github.com/bcit-tlu/hriv/commit/5ba7fa86749d6057de61ed85bff126460fdff69c))

## [0.50.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.50.0...backend-v0.50.1) (2026-09-02)


### Bug Fixes

* **backend:** move reconciliation to worker cron; tune worker resource profile ([#1181](https://github.com/bcit-tlu/hriv/issues/1181)) ([5106fa5](https://github.com/bcit-tlu/hriv/commit/5106fa50ee528a36e2b7f5acc6267e77a3219b50))

## [0.50.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.49.1...backend-v0.50.0) (2026-09-02)


### Features

* **backend:** add durable job model foundation ([#1172](https://github.com/bcit-tlu/hriv/issues/1172)) ([8c34cb7](https://github.com/bcit-tlu/hriv/commit/8c34cb7cf4645ddfb6e540fb42cffa0e7d8c5ec4))


### Bug Fixes

* **backend:** close bulk-import race and add read-only jobs API ([#1175](https://github.com/bcit-tlu/hriv/issues/1175)) ([4f00833](https://github.com/bcit-tlu/hriv/commit/4f008335c3b167d97b9eceb15d9c002a3a67a668))
* **backend:** remove bulk import coordinator slot accounting ([#1171](https://github.com/bcit-tlu/hriv/issues/1171)) ([c612c15](https://github.com/bcit-tlu/hriv/commit/c612c158511eb87b3d531697c66a2e041a83a6a9))

## [0.49.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.49.0...backend-v0.49.1) (2026-09-01)


### Bug Fixes

* **backend:** log delivery failures ([#1169](https://github.com/bcit-tlu/hriv/issues/1169)) ([4808257](https://github.com/bcit-tlu/hriv/commit/4808257d734d0905c6853f2730b5c5f39fc47f49))

## [0.49.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.48.0...backend-v0.49.0) (2026-08-31)


### Features

* **backend:** add user deactivation controls ([#1148](https://github.com/bcit-tlu/hriv/issues/1148)) ([21d0501](https://github.com/bcit-tlu/hriv/commit/21d0501c99d11ce2ff03c788b4120de7c8c6dc2f))
* **backend:** enforce tile authorization with image-scoped HMAC tokens ([#1159](https://github.com/bcit-tlu/hriv/issues/1159)) ([0a432cc](https://github.com/bcit-tlu/hriv/commit/0a432cc581473c3a427f3e97dc0a1ebec9b32ce6))


### Bug Fixes

* address review follow-up issues ([#1167](https://github.com/bcit-tlu/hriv/issues/1167)) ([24aa09c](https://github.com/bcit-tlu/hriv/commit/24aa09cb5ee6a63de748183e360a3ec86494d7ca))

## [0.48.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.47.0...backend-v0.48.0) (2026-08-31)


### Features

* add chromatic UI ([#1081](https://github.com/bcit-tlu/hriv/issues/1081)) ([a45ab2d](https://github.com/bcit-tlu/hriv/commit/a45ab2dcd3682fed7f7a5d685978b80cae230727))

## [0.47.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.46.0...backend-v0.47.0) (2026-08-31)


### Features

* **feedback:** switch "Report Issue" to "Send Feedback" with email delivery ([#1126](https://github.com/bcit-tlu/hriv/issues/1126)) ([6b97615](https://github.com/bcit-tlu/hriv/commit/6b97615b6169dfc4ec113624eba03d751755f50f))


### Bug Fixes

* **backend/frontend:** surface source-image and bulk-import processing errors ([#1134](https://github.com/bcit-tlu/hriv/issues/1134)) ([79011d2](https://github.com/bcit-tlu/hriv/commit/79011d22e44576356f17b83de0eb457742e55eae))
* **backend:** normalize client-supplied filenames at ingestion ([#1140](https://github.com/bcit-tlu/hriv/issues/1140)) ([5f46055](https://github.com/bcit-tlu/hriv/commit/5f460554cd533080a8fa3899b833d5ad5218e059))
* **backup:** merge shared backup state so concurrent runs cannot clobber it ([#1143](https://github.com/bcit-tlu/hriv/issues/1143)) ([06c121e](https://github.com/bcit-tlu/hriv/commit/06c121edb6962688454ba9f60d0528077f5ae9c1))
* **frontend:** surface failed image processing after reload ([#1142](https://github.com/bcit-tlu/hriv/issues/1142)) ([650687d](https://github.com/bcit-tlu/hriv/commit/650687d3db82483ccd5b349f3745f2ac8ae2d3d6))

## [0.46.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.45.0...backend-v0.46.0) (2026-08-24)


### Features

* **backend,frontend:** add monotonic browse revision and 304 short-circuit ([#1108](https://github.com/bcit-tlu/hriv/issues/1108)) ([641c1a7](https://github.com/bcit-tlu/hriv/commit/641c1a76169744ef25f7ff198c651992d3b28846))

## [0.45.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.44.0...backend-v0.45.0) (2026-08-24)


### Features

* **backend:** make dedicated worker execution mandatory in production ([#1077](https://github.com/bcit-tlu/hriv/issues/1077)) ([8959c32](https://github.com/bcit-tlu/hriv/commit/8959c328ac68a057b6188b0df0e28ab38dca7af0))


### Bug Fixes

* **backend:** hide Admin-program users from non-admin callers ([#1087](https://github.com/bcit-tlu/hriv/issues/1087)) ([d417711](https://github.com/bcit-tlu/hriv/commit/d4177111626aa3c5703d248280f8495e74168057))
* **tile-order:** prevent stale GET /tile-order from seeding stale CAS revision ([#1089](https://github.com/bcit-tlu/hriv/issues/1089)) ([db910e9](https://github.com/bcit-tlu/hriv/commit/db910e930d4e459b0500aecf2f7f65126e969c49))

## [0.44.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.43.0...backend-v0.44.0) (2026-08-12)


### Features

* expose component versions to instructors in About dialog ([#1021](https://github.com/bcit-tlu/hriv/issues/1021)) ([945f105](https://github.com/bcit-tlu/hriv/commit/945f10570c75a737b1940eb8b666e397c9348beb))

## [0.43.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.42.0...backend-v0.43.0) (2026-08-11)


### Features

* **admin:** add archive manifest and format-version validation to filesystem export/import ([#1003](https://github.com/bcit-tlu/hriv/issues/1003)) ([e1f365d](https://github.com/bcit-tlu/hriv/commit/e1f365d601259850fc2a74e041f2f544b7c5a005))
* **admin:** configurable retention policy for retained files-import archives ([#1001](https://github.com/bcit-tlu/hriv/issues/1001)) ([c6070e1](https://github.com/bcit-tlu/hriv/commit/c6070e110bb8386ca5dc05d851bea5c4a57ecef7))
* **admin:** verify retained import archive integrity with recorded SHA-256 checksums ([#1004](https://github.com/bcit-tlu/hriv/issues/1004)) ([60622df](https://github.com/bcit-tlu/hriv/commit/60622df8dcafc89e1e84cf937894ca711d8d8e8e))


### Performance Improvements

* **admin:** cache validated manifest entry to avoid double fetch on per-file restore ([#1009](https://github.com/bcit-tlu/hriv/issues/1009)) ([7882a68](https://github.com/bcit-tlu/hriv/commit/7882a68da6453b52de752391f1eb8482833b3fef))

## [0.42.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.41.2...backend-v0.42.0) (2026-08-10)


### Features

* add atomic, revisioned tile-order API with set-based updates ([#994](https://github.com/bcit-tlu/hriv/issues/994)) ([a5f9b96](https://github.com/bcit-tlu/hriv/commit/a5f9b96087560cf5e64a833fcc8eb9eb637b20ee))
* add reorder operation correlation, timing, and diagnostic telemetry ([#993](https://github.com/bcit-tlu/hriv/issues/993)) ([ec67619](https://github.com/bcit-tlu/hriv/commit/ec67619ed042e0837dd929e809ec83a5a4452165))
* migrate Manage Categories to the shared tile-ordering workflow ([#999](https://github.com/bcit-tlu/hriv/issues/999)) ([b95fd59](https://github.com/bcit-tlu/hriv/commit/b95fd5976c60b977bf12b4ebca122fb06be942d9))

## [0.41.2](https://github.com/bcit-tlu/hriv/compare/backend-v0.41.1...backend-v0.41.2) (2026-07-21)


### Bug Fixes

* removes Grafana dashboards as part of the migration to a separate git ([#986](https://github.com/bcit-tlu/hriv/issues/986)) ([925ccff](https://github.com/bcit-tlu/hriv/commit/925ccff9e0bd612998fe804d374c417988579473))

## [0.41.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.41.0...backend-v0.41.1) (2026-07-21)


### Bug Fixes

* **backend:** coerce telemetry page field to bounded allowlist ([#965](https://github.com/bcit-tlu/hriv/issues/965)) ([a843180](https://github.com/bcit-tlu/hriv/commit/a84318003051b302eb493c44c6ec47b0d6495418))

## [0.41.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.40.1...backend-v0.41.0) (2026-07-20)


### Features

* **observability:** navigation direction telemetry, Sankey funnel rework, service-health metric fixes ([#961](https://github.com/bcit-tlu/hriv/issues/961)) ([6c9efc3](https://github.com/bcit-tlu/hriv/commit/6c9efc3562bb5fb06fdc6c5ac693ef5b77966609))
* **observability:** navigation transition telemetry and path panels ([#953](https://github.com/bcit-tlu/hriv/issues/953)) ([0cdb3e3](https://github.com/bcit-tlu/hriv/commit/0cdb3e377f32527dd749014539419cd3381ad51d))


### Bug Fixes

* **backend:** store image file size in bytes instead of megabytes ([#956](https://github.com/bcit-tlu/hriv/issues/956)) ([2283530](https://github.com/bcit-tlu/hriv/commit/2283530b03dcfd7bce28e09fbf79e62b787937e3))
* **backend:** treat inherited program/group restrictions as pre-existing on category create ([#949](https://github.com/bcit-tlu/hriv/issues/949)) ([f482adf](https://github.com/bcit-tlu/hriv/commit/f482adfc7716427a598f1c71a1248f0702e7c7c8))

## [0.40.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.40.0...backend-v0.40.1) (2026-07-20)


### Bug Fixes

* **observability:** usage dashboard pie legends and human-readable image/category names ([#947](https://github.com/bcit-tlu/hriv/issues/947)) ([7a2e3c2](https://github.com/bcit-tlu/hriv/commit/7a2e3c26c624932bee40544d7b3eed602bb23f9b))

## [0.40.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.39.1...backend-v0.40.0) (2026-07-20)


### Features

* **observability:** analytics-tier telemetry events, dashboard panels, and docs ([#944](https://github.com/bcit-tlu/hriv/issues/944)) ([c738808](https://github.com/bcit-tlu/hriv/commit/c738808b43d96a4265ef0b4fd04547ff32210ec4))


### Bug Fixes

* surface tiles volume ENOSPC failures ([#943](https://github.com/bcit-tlu/hriv/issues/943)) ([60af033](https://github.com/bcit-tlu/hriv/commit/60af03336adcf8c25e8325defae5b67cbe425785))

## [0.39.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.39.0...backend-v0.39.1) (2026-07-17)


### Bug Fixes

* triggering CI build for all components ([#937](https://github.com/bcit-tlu/hriv/issues/937)) ([2f5745a](https://github.com/bcit-tlu/hriv/commit/2f5745a1845399f7cb964cfa73999483d1f7624b))

## [0.39.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.38.0...backend-v0.39.0) (2026-07-15)


### Features

* complete frontend observability events, ingestion, and docs ([#928](https://github.com/bcit-tlu/hriv/issues/928)) ([e2f59ae](https://github.com/bcit-tlu/hriv/commit/e2f59aef4b041641b538cf321b543b303bb6e7cd))


### Bug Fixes

* **observability:** consolidate HRIV Grafana dashboards ([#931](https://github.com/bcit-tlu/hriv/issues/931)) ([cf716cf](https://github.com/bcit-tlu/hriv/commit/cf716cf4ec22301419d6291aa81faddce9617057))

## [0.38.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.37.0...backend-v0.38.0) (2026-07-14)


### Features

* **observability:** add restore and build telemetry ([#925](https://github.com/bcit-tlu/hriv/issues/925)) ([6197188](https://github.com/bcit-tlu/hriv/commit/619718896b39f64d97992bc5ae4c85616faecbc2))

## [0.37.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.36.0...backend-v0.37.0) (2026-07-14)


### Features

* **observability:** split backup and archive telemetry ([#922](https://github.com/bcit-tlu/hriv/issues/922)) ([98e2d49](https://github.com/bcit-tlu/hriv/commit/98e2d4932688182a804fe0875984481645b0030b))

## [0.36.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.35.0...backend-v0.36.0) (2026-07-14)


### Features

* **backend:** add normalized tile delivery metrics ([#921](https://github.com/bcit-tlu/hriv/issues/921)) ([6c7e019](https://github.com/bcit-tlu/hriv/commit/6c7e019149bde20b53df38bab0943c6faac1396f))
* **observability:** publish authoritative synthetic metrics ([#918](https://github.com/bcit-tlu/hriv/issues/918)) ([fc5dd70](https://github.com/bcit-tlu/hriv/commit/fc5dd70ec3be58d7ba49f1d2e8091d2e8ca0aaa1))

## [0.35.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.34.0...backend-v0.35.0) (2026-07-14)


### Features

* define observability contracts ([#915](https://github.com/bcit-tlu/hriv/issues/915)) ([4ff5050](https://github.com/bcit-tlu/hriv/commit/4ff5050c1d5509b2a0a7cabb6d6c695bd5768ffb))

## [0.34.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.33.0...backend-v0.34.0) (2026-07-13)


### Features

* **observability:** versioned usage telemetry, canonical auth logs, usage dashboard, synthetic monitor release ([#892](https://github.com/bcit-tlu/hriv/issues/892)) ([e61636c](https://github.com/bcit-tlu/hriv/commit/e61636cfa1a8bb8790e22aa19e96f505c04c7f22))

## [0.33.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.32.3...backend-v0.33.0) (2026-07-13)


### Features

* **observability:** implement HRIV frontend and backend observability ([#883](https://github.com/bcit-tlu/hriv/issues/883)) ([8b8394b](https://github.com/bcit-tlu/hriv/commit/8b8394b66af60dd23fc16824d43bc6930e52bc9e))

## [0.32.3](https://github.com/bcit-tlu/hriv/compare/backend-v0.32.2...backend-v0.32.3) (2026-07-11)


### Bug Fixes

* stabilize bulk import completion and auth polling ([#873](https://github.com/bcit-tlu/hriv/issues/873)) ([#874](https://github.com/bcit-tlu/hriv/issues/874)) ([e439950](https://github.com/bcit-tlu/hriv/commit/e43995084632f8336a2bf143f0c7222d235c417e))

## [0.32.2](https://github.com/bcit-tlu/hriv/compare/backend-v0.32.1...backend-v0.32.2) (2026-07-10)


### Bug Fixes

* **backend:** retry transient migration bootstrap outages ([#869](https://github.com/bcit-tlu/hriv/issues/869)) ([56cef30](https://github.com/bcit-tlu/hriv/commit/56cef30385a9e88cca2ff03042e3c9e16765fa44))

## [0.32.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.32.0...backend-v0.32.1) (2026-07-10)


### Bug Fixes

* **backend:** harden rebuild-tiles worker reliability ([#862](https://github.com/bcit-tlu/hriv/issues/862)) ([ddbd39d](https://github.com/bcit-tlu/hriv/commit/ddbd39dd237972e15168891911e2720d1f733763))

## [0.32.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.31.1...backend-v0.32.0) (2026-07-09)


### Features

* queue rebuild_tiles after filesystem import and add manual Rebuild Tiles UI ([#856](https://github.com/bcit-tlu/hriv/issues/856)) ([6e17b90](https://github.com/bcit-tlu/hriv/commit/6e17b9000e2dcbf67a71cebef2b60ebe714ddfec))

## [0.31.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.31.0...backend-v0.31.1) (2026-07-09)


### Bug Fixes

* **backend:** harden chunk lock acquisition and add storage health probes ([#854](https://github.com/bcit-tlu/hriv/issues/854)) ([5b260ce](https://github.com/bcit-tlu/hriv/commit/5b260cec570f342098918c711cf91603f34d33bf))

## [0.31.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.30.0...backend-v0.31.0) (2026-07-09)


### Features

* **backend,frontend:** resumable chunked upload for large filesystem import archives ([#851](https://github.com/bcit-tlu/hriv/issues/851)) ([a38c455](https://github.com/bcit-tlu/hriv/commit/a38c45525544c40367836608ef15a3a6c0a45fe1))

## [0.30.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.29.1...backend-v0.30.0) (2026-07-08)


### Features

* **backend,frontend:** backup archive management — list and purge stored archives ([#846](https://github.com/bcit-tlu/hriv/issues/846)) ([250f7e4](https://github.com/bcit-tlu/hriv/commit/250f7e4ee7e2040c52b1d6075ee6c3fd34c10b58))


### Bug Fixes

* **backend:** robust, efficient filesystem import with on-volume staging + re-run ([#838](https://github.com/bcit-tlu/hriv/issues/838)) ([d9af9bc](https://github.com/bcit-tlu/hriv/commit/d9af9bcc06315315c2d0377f15c3299fa131e2a3))

## [0.29.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.29.0...backend-v0.29.1) (2026-07-07)


### Bug Fixes

* **admin:** allow large filesystem-import uploads through nginx ([#833](https://github.com/bcit-tlu/hriv/issues/833)) ([98d4883](https://github.com/bcit-tlu/hriv/commit/98d4883806889cf9f9081ff794bda994f1490880))

## [0.29.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.28.0...backend-v0.29.0) (2026-07-07)


### Features

* **admin:** per-file restore from backup snapshots via Admin UI ([#828](https://github.com/bcit-tlu/hriv/issues/828)) ([dc047ae](https://github.com/bcit-tlu/hriv/commit/dc047aeb7f62b827bc03febf342d604d9348c742))
* **admin:** source-images-only filesystem export with scan-phase progress and cancellation ([#821](https://github.com/bcit-tlu/hriv/issues/821)) ([c3eae16](https://github.com/bcit-tlu/hriv/commit/c3eae1622918b612bf4ea9f497206297d800d083))


### Bug Fixes

* **admin:** cap pigz parallelism for filesystem export ([#829](https://github.com/bcit-tlu/hriv/issues/829)) ([87516ad](https://github.com/bcit-tlu/hriv/commit/87516ade040dc6ad13a1d1963b3b4a8bc54310d7))
* **admin:** handle session loss during import and make task cancel idempotent ([#820](https://github.com/bcit-tlu/hriv/issues/820)) ([067fb77](https://github.com/bcit-tlu/hriv/commit/067fb776a1af4eddbb3c06c5d70b10a6828c173c))

## [0.28.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.27.1...backend-v0.28.0) (2026-07-03)


### Features

* **backend:** add Teams feedback delivery ([#802](https://github.com/bcit-tlu/hriv/issues/802)) ([2fe8ca3](https://github.com/bcit-tlu/hriv/commit/2fe8ca30cc08878356700822e6d4fddd8fe8a2b5))

## [0.27.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.27.0...backend-v0.27.1) (2026-07-03)


### Bug Fixes

* **backend:** prevent zone anti-affinity rolling-update deadlock ([#798](https://github.com/bcit-tlu/hriv/issues/798)) ([01719a6](https://github.com/bcit-tlu/hriv/commit/01719a6415eb83fa7c444df1c81738b64a448cd3))


### Documentation

* **backend:** document Grafana dashboard filename constraint ([#797](https://github.com/bcit-tlu/hriv/issues/797)) ([c2ccf84](https://github.com/bcit-tlu/hriv/commit/c2ccf848c10fbc423380f4fe456c31bed01fe206))

## [0.27.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.26.0...backend-v0.27.0) (2026-07-02)


### Features

* abstract feedback delivery config ([#791](https://github.com/bcit-tlu/hriv/issues/791)) ([67bba5d](https://github.com/bcit-tlu/hriv/commit/67bba5dbad2a998b9e5fd3ecb197cb390dd13c8a))


### Bug Fixes

* **backend:** reject blank required strings and harden ORM serializers ([#783](https://github.com/bcit-tlu/hriv/issues/783)) ([b7dcad4](https://github.com/bcit-tlu/hriv/commit/b7dcad4809eb910df4b0751ffd0dfdd7227f431e))
* **frontend:** disable non-member program chips + name program in attach error ([#629](https://github.com/bcit-tlu/hriv/issues/629)) ([#778](https://github.com/bcit-tlu/hriv/issues/778)) ([8b5f6c8](https://github.com/bcit-tlu/hriv/commit/8b5f6c8179229c7bd8fb532d2bf68463371a0371))

## [0.26.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.25.1...backend-v0.26.0) (2026-06-30)


### Features

* **people:** chip-based program and group filters on People table ([#761](https://github.com/bcit-tlu/hriv/issues/761)) ([62e5e02](https://github.com/bcit-tlu/hriv/commit/62e5e02ec64c9b77cf27566b5320f68cc28ce3d3))

## [0.25.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.25.0...backend-v0.25.1) (2026-06-29)


### Bug Fixes

* **people:** resolve user update 500, save feedback, deleted program UX, delete dialog UX ([#758](https://github.com/bcit-tlu/hriv/issues/758)) ([e591388](https://github.com/bcit-tlu/hriv/commit/e5913889ca8298614258538438d34d5ba8982bf1))

## [0.25.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.24.1...backend-v0.25.0) (2026-06-24)


### Features

* **backend:** add rebuild-tiles admin task for missing or stale tiles ([#751](https://github.com/bcit-tlu/hriv/issues/751)) ([e91aa6b](https://github.com/bcit-tlu/hriv/commit/e91aa6b0664a55aa14a4a81fa0c1dd83a43f3201))
* **backend:** track tile-cache provenance and staleness ([#747](https://github.com/bcit-tlu/hriv/issues/747)) ([44d2c23](https://github.com/bcit-tlu/hriv/commit/44d2c2354ef4020744c39ee19e5e72ab48eecb4d))

## [0.24.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.24.0...backend-v0.24.1) (2026-06-23)


### Bug Fixes

* **backend:** document split persistence layout ([#745](https://github.com/bcit-tlu/hriv/issues/745)) ([4c1c84d](https://github.com/bcit-tlu/hriv/commit/4c1c84dceaf15e1ba2dd9f046d3c21d9ace62352))

## [0.24.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.23.0...backend-v0.24.0) (2026-06-19)


### Features

* 667 image note metadata field should allow more characters ([#686](https://github.com/bcit-tlu/hriv/issues/686)) ([2a864f8](https://github.com/bcit-tlu/hriv/commit/2a864f89f877f10e2c179a771c8e8448d1e6c8fd))

## [0.23.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.22.0...backend-v0.23.0) (2026-06-18)

### Features

- add changelog notifications for instructors ([#696](https://github.com/bcit-tlu/hriv/issues/696)) ([9f0e365](https://github.com/bcit-tlu/hriv/commit/9f0e3656a3d9fbf09bce0a99bc4f0ea7ae0d314d))
- add optimistic concurrency control to category mutations ([#672](https://github.com/bcit-tlu/hriv/issues/672)) ([8a55eac](https://github.com/bcit-tlu/hriv/commit/8a55eac89aab08dc00cd19c6b4ef8331b51a307f))

### Bug Fixes

- clean up test fixtures and remove unnecessary fetchStatus headers ([#678](https://github.com/bcit-tlu/hriv/issues/678)) ([cc1d76c](https://github.com/bcit-tlu/hriv/commit/cc1d76cbc47301c52e3698f2c8675ad327a56c3a))
- filter 4xx HTTPExceptions from OTel span error recording ([#671](https://github.com/bcit-tlu/hriv/issues/671)) ([515f406](https://github.com/bcit-tlu/hriv/commit/515f4066f3829db21eb5a5a18f661f7aac3409fd))

## [0.22.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.21.0...backend-v0.22.0) (2026-06-10)

### Features

- add groups backend (PR2 of groups refactor) ([#604](https://github.com/bcit-tlu/hriv/issues/604)) ([ebc6e33](https://github.com/bcit-tlu/hriv/commit/ebc6e33596998e08c82c1fec5f3000038eb54f9a))
- paginate/filter user listing + expose group memberships in /me ([#617](https://github.com/bcit-tlu/hriv/issues/617)) ([e282835](https://github.com/bcit-tlu/hriv/commit/e282835e5f2e0844f24ae4e280ca2e11826cae2e))

### Bug Fixes

- harden /api/issues/report against PII leakage and abuse ([#625](https://github.com/bcit-tlu/hriv/issues/625)) ([bb3471c](https://github.com/bcit-tlu/hriv/commit/bb3471cac34a39b72ecc2c5c48113959840b3ab6))
- make category optional for bulk import and display root selection ([#632](https://github.com/bcit-tlu/hriv/issues/632)) ([a602ce7](https://github.com/bcit-tlu/hriv/commit/a602ce742fdd8799430fc5dc3dee3f7b5f44696d))

## [0.21.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.20.1...backend-v0.21.0) (2026-06-05)

### ⚠ BREAKING CHANGES

- remove tenant/cohort program model ([#601](https://github.com/bcit-tlu/hriv/issues/601))

### Features

- remove tenant/cohort program model ([#601](https://github.com/bcit-tlu/hriv/issues/601)) ([818203e](https://github.com/bcit-tlu/hriv/commit/818203ea4ada1e9a697e748f3c7ed4313fcf551c))

## [0.20.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.20.0...backend-v0.20.1) (2026-06-05)

### Bug Fixes

- allow instructors to delete images and categories ([#598](https://github.com/bcit-tlu/hriv/issues/598)) ([e37f0a6](https://github.com/bcit-tlu/hriv/commit/e37f0a6d1bfa56686cc5f23be815db4337919f04))
- normalize email case across all auth paths and cache role mapping ([#590](https://github.com/bcit-tlu/hriv/issues/590)) ([a7e9cc3](https://github.com/bcit-tlu/hriv/commit/a7e9cc36f55156c9e96aaf94bdf171c2978fcc35))

## [0.20.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.19.2...backend-v0.20.0) (2026-06-05)

### Features

- instructor-scoped program (cohort) management ([#581](https://github.com/bcit-tlu/hriv/issues/581)) ([b4ec9c2](https://github.com/bcit-tlu/hriv/commit/b4ec9c2a5906ce3449966ef62f9d5b7076e415ee))

## [0.19.2](https://github.com/bcit-tlu/hriv/compare/backend-v0.19.1...backend-v0.19.2) (2026-06-04)

### Bug Fixes

- **oidc:** case-insensitive email matching and role resolution logging ([#574](https://github.com/bcit-tlu/hriv/issues/574)) ([ef8da2a](https://github.com/bcit-tlu/hriv/commit/ef8da2ad5b2a235483e8518a9d42a496e31ce3c9))

## [0.19.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.19.0...backend-v0.19.1) (2026-06-03)

### Bug Fixes

- resolve OIDC roles by priority instead of token order ([#562](https://github.com/bcit-tlu/hriv/issues/562)) ([9593898](https://github.com/bcit-tlu/hriv/commit/959389852588d49b0d55d570bf3ef118b12ca637))

## [0.19.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.18.1...backend-v0.19.0) (2026-06-02)

### Features

- add sort_order to images for ordering/placement support ([#531](https://github.com/bcit-tlu/hriv/issues/531)) ([453e291](https://github.com/bcit-tlu/hriv/commit/453e291f55b654603d66191484426f3a078d51a8))

## [0.18.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.18.0...backend-v0.18.1) (2026-05-27)

### Bug Fixes

- **backend:** refresh programs before assignment in create_user ([#522](https://github.com/bcit-tlu/hriv/issues/522)) ([bbd5afc](https://github.com/bcit-tlu/hriv/commit/bbd5afce3f00849af288d2736fc37481a794eb45))

## [0.18.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.17.4...backend-v0.18.0) (2026-05-25)

### Features

- **frontend:** PeoplePage bulk management, filters, pagination, and program pills ([#482](https://github.com/bcit-tlu/hriv/issues/482)) ([20558b1](https://github.com/bcit-tlu/hriv/commit/20558b1d638e308cb25f537c070a0812a179a40c))

## [0.17.4](https://github.com/bcit-tlu/hriv/compare/backend-v0.17.3...backend-v0.17.4) (2026-05-25)

### Bug Fixes

- **backend:** allow instructors to see people in search results ([#478](https://github.com/bcit-tlu/hriv/issues/478)) ([1c013e6](https://github.com/bcit-tlu/hriv/commit/1c013e6c12bccb944fab725399d20f6413eddc38))

## [0.17.3](https://github.com/bcit-tlu/hriv/compare/backend-v0.17.2...backend-v0.17.3) (2026-05-25)

### Bug Fixes

- **backend:** remove PII from GitHub issue reports ([#474](https://github.com/bcit-tlu/hriv/issues/474)) ([31609ae](https://github.com/bcit-tlu/hriv/commit/31609aef657e76b104b195341dfddec4c0f2205f))

## [0.17.2](https://github.com/bcit-tlu/hriv/compare/backend-v0.17.1...backend-v0.17.2) (2026-05-25)

### Bug Fixes

- **backend:** prioritize isinstance check in exception handler + add migration role tests ([#467](https://github.com/bcit-tlu/hriv/issues/467)) ([5dd5bc5](https://github.com/bcit-tlu/hriv/commit/5dd5bc538ac2edfa80414a3c9c861b2cb9a6092d))

## [0.17.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.17.0...backend-v0.17.1) (2026-05-25)

### Bug Fixes

- **backend:** extract shared get_client_ip and configure proxy headers ([#461](https://github.com/bcit-tlu/hriv/issues/461)) ([04bff47](https://github.com/bcit-tlu/hriv/commit/04bff476436d9c41c66d0832980e1bfbac80c3ea))

## [0.17.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.16.0...backend-v0.17.0) (2026-05-20)

### Features

- enforce program-scoped student visibility filtering in API ([#431](https://github.com/bcit-tlu/hriv/issues/431)) ([7a4228a](https://github.com/bcit-tlu/hriv/commit/7a4228ad8a261b9d276147ef5966d0da1cf76f81))
- OIDC group-to-program mapping for automated user provisioning ([#432](https://github.com/bcit-tlu/hriv/issues/432)) ([d602c35](https://github.com/bcit-tlu/hriv/commit/d602c3584e42144a260b9a9fcb020a97feb3586b))
- remove image-level program associations ([#386](https://github.com/bcit-tlu/hriv/issues/386), [#387](https://github.com/bcit-tlu/hriv/issues/387), [#396](https://github.com/bcit-tlu/hriv/issues/396)) ([#422](https://github.com/bcit-tlu/hriv/issues/422)) ([29918ab](https://github.com/bcit-tlu/hriv/commit/29918abb1e471ca985fbf56e55a2963cf95d533f))

## [0.16.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.15.0...backend-v0.16.0) (2026-05-19)

### Features

- cancel orphaned tasks on upload failure + atomic replace-image ([#418](https://github.com/bcit-tlu/hriv/issues/418)) ([e8be0f3](https://github.com/bcit-tlu/hriv/commit/e8be0f3448f6ef6507c9d245655cfd2a3830c8ac))

## [0.15.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.14.1...backend-v0.15.0) (2026-05-18)

### Features

- add OpenTelemetry tracing to image and bulk import operations ([#366](https://github.com/bcit-tlu/hriv/issues/366)) ([345b85a](https://github.com/bcit-tlu/hriv/commit/345b85ac819bccfe63edc370e2baa04c158e8d55))

### Bug Fixes

- add pre-flight schema privilege check to Alembic bootstrap ([#380](https://github.com/bcit-tlu/hriv/issues/380)) ([19f22df](https://github.com/bcit-tlu/hriv/commit/19f22df621a23afddc899bdb7f45909be498b10f))
- preserve OpenTelemetry LoggingHandler during logging setup ([#378](https://github.com/bcit-tlu/hriv/issues/378)) ([393349d](https://github.com/bcit-tlu/hriv/commit/393349d7da846f29fdfcfe9886c61f2d8e722d19))

## [0.14.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.14.0...backend-v0.14.1) (2026-05-12)

### Bug Fixes

- check actual table ownership before SET ROLE in migration 0003 ([#357](https://github.com/bcit-tlu/hriv/issues/357)) ([eac57c8](https://github.com/bcit-tlu/hriv/commit/eac57c84577ed595e75e59261d7e4ce49747d136))
- fall back to inherited role when DB owner is not assumable ([#356](https://github.com/bcit-tlu/hriv/issues/356)) ([793485f](https://github.com/bcit-tlu/hriv/commit/793485f336e4599198b6b16614983d5af3cac04e))
- migration 0003 silent failure — introspect FK name + fix logger suppression ([#352](https://github.com/bcit-tlu/hriv/issues/352)) ([17c18ab](https://github.com/bcit-tlu/hriv/commit/17c18abbef2533e0698bed171899aa93d24536e4))
- SET ROLE to DB owner before DDL in migration 0003 ([#354](https://github.com/bcit-tlu/hriv/issues/354)) ([e50643f](https://github.com/bcit-tlu/hriv/commit/e50643f6e00baaae8c800fa1e51f41511594bbd4))

## [0.14.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.13.0...backend-v0.14.0) (2026-05-11)

### Features

- add exception recording and error status to admin and bulk impo… ([#350](https://github.com/bcit-tlu/hriv/issues/350)) ([4d21921](https://github.com/bcit-tlu/hriv/commit/4d21921ad551f5cf5d3da6888df2273e9ea3f3e8))

## [0.13.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.12.0...backend-v0.13.0) (2026-05-11)

### Features

- add exception recording and error status to worker OTEL spans ([#343](https://github.com/bcit-tlu/hriv/issues/343)) ([a1d98c2](https://github.com/bcit-tlu/hriv/commit/a1d98c289e4cffbc6edb89c5021003fbb43ff135))

## [0.12.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.11.0...backend-v0.12.0) (2026-05-11)

### Features

- implement RBAC with program-scoped category visibility ([#327](https://github.com/bcit-tlu/hriv/issues/327)) ([b8c5ee7](https://github.com/bcit-tlu/hriv/commit/b8c5ee71ba47b5d4dad80ca0ba9a9f8b0bf29e8f))

## [0.11.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.10.0...backend-v0.11.0) (2026-05-09)

### Features

- propagate user identity to OTEL trace spans ([#319](https://github.com/bcit-tlu/hriv/issues/319)) ([240a2d2](https://github.com/bcit-tlu/hriv/commit/240a2d2462839dd315822911f815bf94ad62b6b8))
- reject duplicate category names within same parent ([#311](https://github.com/bcit-tlu/hriv/issues/311)) ([9a06a1b](https://github.com/bcit-tlu/hriv/commit/9a06a1b65705e6c54d4c46f2059bb932b346e3f9))

### Bug Fixes

- exclude OIDC subject and password hash from admin export ([#316](https://github.com/bcit-tlu/hriv/issues/316)) ([10e1ac9](https://github.com/bcit-tlu/hriv/commit/10e1ac9118d95ad2aeeccf763d8c840261520509))

## [0.10.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.9.0...backend-v0.10.0) (2026-05-06)

### Features

- add automated maintenance mode for backup restores ([#285](https://github.com/bcit-tlu/hriv/issues/285)) ([98f2d67](https://github.com/bcit-tlu/hriv/commit/98f2d67fbf61ad7cd2f63ae69f03b0484654c71f))
- detect pyramidal TIFF/SVS metadata and auto-populate measurement config ([#307](https://github.com/bcit-tlu/hriv/issues/307)) ([893e4df](https://github.com/bcit-tlu/hriv/commit/893e4df570cb12d172ca698c1968350f0a2c6c60))

### Bug Fixes

- return 507 on disk-full instead of unhandled 500 ([#299](https://github.com/bcit-tlu/hriv/issues/299)) ([2f5fa19](https://github.com/bcit-tlu/hriv/commit/2f5fa191170f1bed8396e6d8b0454685899a0f17))
- show zip upload progress ([#291](https://github.com/bcit-tlu/hriv/issues/291)) ([38ff8b7](https://github.com/bcit-tlu/hriv/commit/38ff8b76a11a5ab7eb1c4db9464a5fa360e66d18))

## [0.9.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.8.2...backend-v0.9.0) (2026-05-03)

### Features

- **chart/backend:** add Redis and arq worker support ([#245](https://github.com/bcit-tlu/hriv/issues/245)) ([206cb86](https://github.com/bcit-tlu/hriv/commit/206cb86ddac474f6b90146ffcc63ff8cc67f48a4))
- implement image replacement in Edit Image modal ([#261](https://github.com/bcit-tlu/hriv/issues/261)) ([d916541](https://github.com/bcit-tlu/hriv/commit/d916541c58d5db5bcf5b1c53bacab763c5c65cd0))
- robust filesystem import with progress tracking and cancellation ([#258](https://github.com/bcit-tlu/hriv/issues/258)) ([50a0c0f](https://github.com/bcit-tlu/hriv/commit/50a0c0f1b33cec6bccf75741971a313c1cf11a65))

### Bug Fixes

- **backend:** add actionable error messages for bootstrap connection failures ([#230](https://github.com/bcit-tlu/hriv/issues/230)) ([e456c34](https://github.com/bcit-tlu/hriv/commit/e456c34d9c148ea8e5b0e117173a187c76ba7a51))
- **backend:** use reporter role instead of name in issue title ([#226](https://github.com/bcit-tlu/hriv/issues/226)) ([33e0a72](https://github.com/bcit-tlu/hriv/commit/33e0a72fc2eae2b527c0b172c95890cf2cf6a1c1))
- **otel:** bootstrap SDK in uvicorn --reload child processes ([#249](https://github.com/bcit-tlu/hriv/issues/249)) ([b63e9fe](https://github.com/bcit-tlu/hriv/commit/b63e9fe8f66d1b1e555981920bacb276c871a4c9))

## [0.8.2](https://github.com/bcit-tlu/hriv/compare/backend-v0.8.1...backend-v0.8.2) (2026-04-23)

### Bug Fixes

- **backend:** improve issue report title, body order, and labeling ([#218](https://github.com/bcit-tlu/hriv/issues/218)) ([118584a](https://github.com/bcit-tlu/hriv/commit/118584a573ad15b40b1d076e5c4edb0a3dc8332b))

## [0.8.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.8.0...backend-v0.8.1) (2026-04-23)

### Bug Fixes

- **backend:** normalize GITHUB_REPO to owner/repo format at startup ([#211](https://github.com/bcit-tlu/hriv/issues/211)) ([6237a90](https://github.com/bcit-tlu/hriv/commit/6237a9093a7188c67c4a93da118174ca3559979a))

## [0.8.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.7.1...backend-v0.8.0) (2026-04-22)

### Features

- **version:** split build-identity from display-identity; inject APP_VERSION via Helm ([#197](https://github.com/bcit-tlu/hriv/issues/197)) ([c20730a](https://github.com/bcit-tlu/hriv/commit/c20730adf04497bd52f599e7476b01003c9f937f))

## [0.7.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.7.0...backend-v0.7.1) (2026-04-21)

### Bug Fixes

- **backend:** log app version on startup ([#183](https://github.com/bcit-tlu/hriv/issues/183)) ([bf37b85](https://github.com/bcit-tlu/hriv/commit/bf37b85192dd605d7dd7f1cd147cbd35a644fb3c))
- **release:** switch to language-specific release types ([#179](https://github.com/bcit-tlu/hriv/issues/179)) ([1ebba10](https://github.com/bcit-tlu/hriv/commit/1ebba106d1ed743087aea2f0f7a3b9905f07af81))

## [0.7.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.6.0...backend-v0.7.0) (2026-04-21)

### Features

- **versions:** auto-publish backup version via ConfigMap mount ([#155](https://github.com/bcit-tlu/hriv/issues/155)) ([0ce22ec](https://github.com/bcit-tlu/hriv/commit/0ce22ecc6ff0c5c48eb58402a81dff7c598e3d95))

### Bug Fixes

- **backend:** include app version in health endpoint response ([#164](https://github.com/bcit-tlu/hriv/issues/164)) ([3906a27](https://github.com/bcit-tlu/hriv/commit/3906a27a710af94eda14eeeccb8e062b78c64799))
- **backend:** include app version in readiness probe response ([#169](https://github.com/bcit-tlu/hriv/issues/169)) ([2fd67cc](https://github.com/bcit-tlu/hriv/commit/2fd67ccea8980eae590ee95ce625772b0ec9db05))
- **backend:** read FastAPI version from APP_VERSION env var ([#160](https://github.com/bcit-tlu/hriv/issues/160)) ([d637f0a](https://github.com/bcit-tlu/hriv/commit/d637f0a45525cc40febea6a39fb0e2a8c74616d7))
- **release:** reset manifest to last stable version for clean 0.7.0 graduation ([#176](https://github.com/bcit-tlu/hriv/issues/176)) ([2c0d2fc](https://github.com/bcit-tlu/hriv/commit/2c0d2fc0d65885b46741689147aa7e751976747e))
- **release:** use rc1 prerelease format instead of rc.1 ([#166](https://github.com/bcit-tlu/hriv/issues/166)) ([277045b](https://github.com/bcit-tlu/hriv/commit/277045b79fdbc652ba1b9864de5fa0f591af324f))
- remove unused release graduation markers to trigger stable releases ([#173](https://github.com/bcit-tlu/hriv/issues/173)) ([b59d14a](https://github.com/bcit-tlu/hriv/commit/b59d14a5fcb8a315d095641302b565f94283faf9))

## [0.7.0-rc3](https://github.com/bcit-tlu/hriv/compare/backend-v0.7.0-rc2...backend-v0.7.0-rc3) (2026-04-21)

### Bug Fixes

- **backend:** include app version in readiness probe response ([#169](https://github.com/bcit-tlu/hriv/issues/169)) ([2fd67cc](https://github.com/bcit-tlu/hriv/commit/2fd67ccea8980eae590ee95ce625772b0ec9db05))

## [0.7.0-rc2](https://github.com/bcit-tlu/hriv/compare/backend-v0.7.0-rc1...backend-v0.7.0-rc2) (2026-04-21)

### Features

- add drag-and-drop reordering to Manage Categories dialog ([444ec21](https://github.com/bcit-tlu/hriv/commit/444ec21c30df24370d44eada69b60518d64a6b83))
- add processing progress percentage to snackbar ([5c7197b](https://github.com/bcit-tlu/hriv/commit/5c7197b3b0c5f04058f39f23a134a4bda2b83d09))
- add server-side concurrency guard for background admin tasks ([c47b775](https://github.com/bcit-tlu/hriv/commit/c47b775f0dcd4449235bc67c1979b3209588f23d))
- add task cancellation with cancel button in UI ([1a60d7d](https://github.com/bcit-tlu/hriv/commit/1a60d7dfc79b90de07f7b69510f8e4128d15f339))
- **admin:** auto-scroll log viewer, byte-based export progress, force-cancel fix ([3a4d240](https://github.com/bcit-tlu/hriv/commit/3a4d24095b96f1ad0c6dfef963d24a83c5e702c2))
- **auth:** enforce JWT_SECRET via REQUIRE_JWT_SECRET flag ([6106b03](https://github.com/bcit-tlu/hriv/commit/6106b03482b19e6c538bb3773b3b860117b1eafa))
- **auth:** enforce JWT_SECRET via REQUIRE_JWT_SECRET flag ([d9ba89d](https://github.com/bcit-tlu/hriv/commit/d9ba89da7f8e58f05bc1e52fe6cd79bd513e0973))
- **backend:** adopt Alembic for database migrations ([68685c2](https://github.com/bcit-tlu/hriv/commit/68685c23f50f060fdef18854c77b8a7039b77117))
- **backend:** adopt Alembic for database migrations ([72d8115](https://github.com/bcit-tlu/hriv/commit/72d811577e58b8a190f18e93449d2f0ca8b63353))
- **backend:** wrap uvicorn with opentelemetry-instrument in production ([0e7b7e7](https://github.com/bcit-tlu/hriv/commit/0e7b7e7a639bb8fb39db5a8de1c4eb53aae99f9d))
- center-crop card thumbnails for recognisable image previews ([#140](https://github.com/bcit-tlu/hriv/issues/140)) ([ec9f31c](https://github.com/bcit-tlu/hriv/commit/ec9f31c3db00de849c66765b74c081794d6225df))
- **ci:** switch to per-component Release Please packages for independent versioning ([de8ff81](https://github.com/bcit-tlu/hriv/commit/de8ff8108da1d4a8af08cc4017de251435d700ba))
- decouple admin import/export into background tasks with snackbar notifications ([374a197](https://github.com/bcit-tlu/hriv/commit/374a197318125f062b5ee214b964935cffc8b80a))
- display image dimensions and file size on image cards ([8f1b244](https://github.com/bcit-tlu/hriv/commit/8f1b2447e5981d1bcb14929e503ffed2b4790365))
- gate footer versions to admins and surface per-component versions ([#149](https://github.com/bcit-tlu/hriv/issues/149)) ([#150](https://github.com/bcit-tlu/hriv/issues/150)) ([b3447dd](https://github.com/bcit-tlu/hriv/commit/b3447dd997a419485b17804b8823d0b0d3c06fda))
- granular progress tracking via pyvips eval signals and status messages ([571b268](https://github.com/bcit-tlu/hriv/commit/571b268fddf9340b138b310fc8bdbf7d72ac57be))
- mirror Add Image fields in Bulk Import modal via shared ImageMetadataFields component ([6a73c6b](https://github.com/bcit-tlu/hriv/commit/6a73c6bd65cfa7467bbb789ae234f53a3ac53fa8))
- Phase 4 — Performance (nginx tile sidecar + optimised category tree) ([afd9912](https://github.com/bcit-tlu/hriv/commit/afd99122ebdf1fc43eb20bd898d28743d2f085c5))
- Phase 5 — Refinements (optimistic concurrency, task queue, rate limiting) ([178de9c](https://github.com/bcit-tlu/hriv/commit/178de9cb51a476ebdc0942178a755783d2cc0e42))
- reduce health check log noise in local dev ([537a3ee](https://github.com/bcit-tlu/hriv/commit/537a3ee6cab543f168c993c06516ba5ac8272ad0))
- **versions:** auto-publish backup version via ConfigMap mount ([#155](https://github.com/bcit-tlu/hriv/issues/155)) ([0ce22ec](https://github.com/bcit-tlu/hriv/commit/0ce22ecc6ff0c5c48eb58402a81dff7c598e3d95))

### Bug Fixes

- add progress and file_size to admin test mock ([fe7b21c](https://github.com/bcit-tlu/hriv/commit/fe7b21c964effe520a22238eb59a4b01fea27584))
- add redis as explicit dependency in pyproject.toml ([a382f4f](https://github.com/bcit-tlu/hriv/commit/a382f4fd2fdf4cc1f75b434b8055ad17c96a3a1e))
- add session.rollback() before error handlers in single-session task runners ([7df7361](https://github.com/bcit-tlu/hriv/commit/7df7361c9da906ee1014a59340172fcbae4f788b))
- address Devin Review findings — sidecar placement + 304 headers ([e325b66](https://github.com/bcit-tlu/hriv/commit/e325b666350ae65287ca15c68cd3af1b558ca21d))
- address review findings — revert arq in bulk import, fix stale version on clear overlays ([3fc53c0](https://github.com/bcit-tlu/hriv/commit/3fc53c08648ca17c49a37190b273ea6c8359bc36))
- **admin_ops:** keep os.rename for same-fs sibling moves to preserve rollback safety ([c23d18a](https://github.com/bcit-tlu/hriv/commit/c23d18a45bff4a3eb9826c87460bbcae689bea8a))
- **admin_ops:** use shutil.move for cross-filesystem safe renames ([d611574](https://github.com/bcit-tlu/hriv/commit/d611574609f9477cb7e4137c12b6f70d0bdf4c43))
- **admin:** allow force-cancel and reconcile orphaned admin tasks on startup ([f6b5434](https://github.com/bcit-tlu/hriv/commit/f6b5434f421f6b348827ec5c07c97daefb708e56))
- **admin:** format leftover queue entries as 'adding &lt;name&gt;' not tuples ([6e4a774](https://github.com/bcit-tlu/hriv/commit/6e4a774c91965968c1778ec2e901e7f16af6b099))
- allow students to read programs (GET endpoints) ([e5153c3](https://github.com/bcit-tlu/hriv/commit/e5153c3732f6bc04ac80625491320b23f6a1c2f8))
- **auth:** derive jwt_instance_epoch from JWT_SECRET for multi-worker consistency ([3c26b2d](https://github.com/bcit-tlu/hriv/commit/3c26b2d69fee25fc27ea2e6c45ac1b3ca1233024))
- **backend:** address Devin Review findings for PR [#95](https://github.com/bcit-tlu/hriv/issues/95) ([677a0e6](https://github.com/bcit-tlu/hriv/commit/677a0e6415a286291a556443caa6f5a21687076d))
- **backend:** align Alembic baseline with SQLAlchemy model nullability/indexes ([9e594e3](https://github.com/bcit-tlu/hriv/commit/9e594e34356667ce09ce5354b8a53098feb07829))
- **backend:** align Alembic baseline with SQLAlchemy model nullability/indexes ([ba7c746](https://github.com/bcit-tlu/hriv/commit/ba7c7463d0398fae4c7c9927b82e271d3b18f91c))
- **backend:** async advisory lock + name remaining status indexes ([97eb523](https://github.com/bcit-tlu/hriv/commit/97eb5235bbe61ec2839fb833e837ba687fbc63bc))
- **backend:** async advisory lock + name remaining status indexes ([2e93f70](https://github.com/bcit-tlu/hriv/commit/2e93f7049db59fe9f0c7cab685b96b4cbc9c3a13))
- **backend:** clean up merge markers in README + stamp specific baseline ([92c706a](https://github.com/bcit-tlu/hriv/commit/92c706a8fc9ff4480597953765732de1b4620fc1))
- **backend:** clean up merge markers in README + stamp specific baseline ([d9752a0](https://github.com/bcit-tlu/hriv/commit/d9752a04c2c682d11e56482b4c9fb85983fc58e1))
- **backend:** dedupe COPY and OpenTelemetry deps, restore legacy-stamp branch ([3dc2bfc](https://github.com/bcit-tlu/hriv/commit/3dc2bfc2524b12fa337cd0aa26e46f1000e1542d))
- **backend:** disable OTEL exporters by default in Docker image ([24baf4f](https://github.com/bcit-tlu/hriv/commit/24baf4f3af1e947c49b75cb088aa693979e4e40d))
- **backend:** handle empty alembic_version left by failed prior migration ([a8c910b](https://github.com/bcit-tlu/hriv/commit/a8c910b452107879ba9e9325e2cae48f73b2c8b0))
- **backend:** include app version in health endpoint response ([#164](https://github.com/bcit-tlu/hriv/issues/164)) ([3906a27](https://github.com/bcit-tlu/hriv/commit/3906a27a710af94eda14eeeccb8e062b78c64799))
- **backend:** offload Alembic to worker thread + align server_defaults ([1778bb9](https://github.com/bcit-tlu/hriv/commit/1778bb93172cc9f093383b4401b600934917f6db))
- **backend:** offload Alembic to worker thread + align server_defaults ([dd51d7f](https://github.com/bcit-tlu/hriv/commit/dd51d7f7788df0ba13c704a4a7e48bdc53d47247))
- **backend:** pg_advisory_lock bootstrap + name indexes to match baseline ([1abdf82](https://github.com/bcit-tlu/hriv/commit/1abdf82eb302375c9b59877bf438dd06829281ee))
- **backend:** pg_advisory_lock bootstrap + name indexes to match baseline ([f6549be](https://github.com/bcit-tlu/hriv/commit/f6549bef8c98abce2615f4eefb37183a75bcb65f))
- **backend:** read FastAPI version from APP_VERSION env var ([#160](https://github.com/bcit-tlu/hriv/issues/160)) ([d637f0a](https://github.com/bcit-tlu/hriv/commit/d637f0a45525cc40febea6a39fb0e2a8c74616d7))
- **backend:** restore legacy-schema stamp in Alembic bootstrap ([1fb998f](https://github.com/bcit-tlu/hriv/commit/1fb998fa649a9fafd915442bfb7bf7ea4e00e738))
- **backend:** run 'upgrade head' after stamping baseline on legacy DBs ([2040d7b](https://github.com/bcit-tlu/hriv/commit/2040d7b1cc251cc299f97aba5ac1e331d2f9617e))
- **backend:** run 'upgrade head' after stamping baseline on legacy DBs ([1f5aabc](https://github.com/bcit-tlu/hriv/commit/1f5aabc398d4140111bdd1933b605753b2358212))
- **backend:** stamp baseline revision instead of head for legacy DBs ([e8ee93c](https://github.com/bcit-tlu/hriv/commit/e8ee93c79852c92c844cf84aeba1edefd86657fc))
- **backend:** update log message to reflect both legacy detection cases ([a9e55e7](https://github.com/bcit-tlu/hriv/commit/a9e55e7dbc82e46fbf053f01aa14a595f7a9c024))
- **backend:** use --workers 1 in prod Dockerfile for OTEL fork safety ([e0636a8](https://github.com/bcit-tlu/hriv/commit/e0636a825327c8af7cfd0003222cedcb3d6e86f5))
- bump version in bulk_update, wrap rate_limit Redis ops in try/except ([3450ed6](https://github.com/bcit-tlu/hriv/commit/3450ed65953dc61df0d28c09da7ea70f4db864c5))
- **chart:** update workload URLs to .latest.ltc.bcit.ca; add epoch derivation tests ([5155709](https://github.com/bcit-tlu/hriv/commit/515570941ad9e43c3c9b64387dab33806230d120))
- check for cancellation after long-running operations in all task runners ([4408653](https://github.com/bcit-tlu/hriv/commit/44086533f4d791166a2b736b654fc6b6c3b430e7))
- check for pre-start cancellation in all 4 background task runners ([5c0084d](https://github.com/bcit-tlu/hriv/commit/5c0084db7f082c7b44aeaefef4a77bac08d2dbfa))
- clean up temp file in run_files_export on cancellation/error ([52b1936](https://github.com/bcit-tlu/hriv/commit/52b1936f5da03a256e4fecc95b07da21056b16c6))
- copy arq CLI binary into runtime image for worker container ([d9a5cf8](https://github.com/bcit-tlu/hriv/commit/d9a5cf87bede6afac08dcbc2227b939e4c4dd5b8))
- correct misleading rollback message and clean up leaked files on task creation failure ([34cc9d9](https://github.com/bcit-tlu/hriv/commit/34cc9d9f960448d8911391430f16301feada026f))
- escape &lt; as \u003c in inline script to prevent &lt;/script&gt; injection ([6823954](https://github.com/bcit-tlu/hriv/commit/68239546e8ad49e62fbde3e5bcdac4310879422c))
- escape interpolated values in OIDC redirect HTML to prevent XSS ([80f5199](https://github.com/bcit-tlu/hriv/commit/80f5199068d7e3cb4c71bfaf9db66024565d3b49))
- exclude admin_tasks/ from filesystem export archive ([2127d6f](https://github.com/bcit-tlu/hriv/commit/2127d6f8d2e796b4fad27a5f82f274235e0a78e6))
- exclude admin_tasks/ from legacy sync filesystem export endpoint ([8b0fd6f](https://github.com/bcit-tlu/hriv/commit/8b0fd6f35050782cc27eb3602f4c8090416c98c4))
- handle multi-value If-None-Match header per RFC 7232 §3.2 ([e0d1fee](https://github.com/bcit-tlu/hriv/commit/e0d1fee9aa9069fa857ef9e94a0241e3d2324083))
- handle poll_task exceptions separately from cancellation, improve cancel test ([1d7fca6](https://github.com/bcit-tlu/hriv/commit/1d7fca609328fc059048e800a1d205fde248cf1f))
- **images:** atomic compare-and-swap for optimistic concurrency ([c32bd70](https://github.com/bcit-tlu/hriv/commit/c32bd7048dbb7c1a7beb9ab2ab9f40e7aacf7c99)), closes [#16](https://github.com/bcit-tlu/hriv/issues/16)
- improve OIDC callback debug logging for IdP claim troubleshooting ([f7332dd](https://github.com/bcit-tlu/hriv/commit/f7332dd36706ebb39def9aafd3a62e0fe84aa4f0))
- include progress and file_size in admin export/import round-trip ([bad7b1f](https://github.com/bcit-tlu/hriv/commit/bad7b1f2d0c158fa75d1431e3e13430cead5390f))
- include sort_order in admin export/import for categories ([fff00c0](https://github.com/bcit-tlu/hriv/commit/fff00c0e163b727006dc55f405fc004411fd6296))
- initialize structured logging in arq worker process ([6656c1e](https://github.com/bcit-tlu/hriv/commit/6656c1e1b123b22e9e874f8c3e59c7f5a092d9b7))
- key rate limiter on IP+email composite to prevent shared-IP bypass ([468ab40](https://github.com/bcit-tlu/hriv/commit/468ab407d28698de3bf27e5d21d68de57736bfd2))
- make db import atomic and use token-based download auth ([b65cc80](https://github.com/bcit-tlu/hriv/commit/b65cc805c2ba924b307d01ab1b93262db8041a30))
- **middleware:** make audit-log path exclusions configurable ([30fad53](https://github.com/bcit-tlu/hriv/commit/30fad532464ef3c2aafb15f3dec74611981a5264))
- **migrations:** run advisory-lock connection with AUTOCOMMIT isolation ([10bdd8e](https://github.com/bcit-tlu/hriv/commit/10bdd8eb87b5104633de47a804418ce29878bb88))
- **migrations:** run advisory-lock connection with AUTOCOMMIT isolation ([3e91748](https://github.com/bcit-tlu/hriv/commit/3e91748c8b2f930cb31a04b60009d7e4369720c9))
- move admin_tasks shelter inside try block to prevent data loss ([5596f6f](https://github.com/bcit-tlu/hriv/commit/5596f6f5032d78727c0c6f62ccf074cecf47279e))
- move admin_tasks.created_by NULL to status_session to prevent deadlock ([829e9f6](https://github.com/bcit-tlu/hriv/commit/829e9f6e58977f79481f8faa89e5cde2b6bb08a1))
- move instance epoch into AuthSettings for multi-worker compatibility ([74a875a](https://github.com/bcit-tlu/hriv/commit/74a875a5e84cd3d7a2b7943737eff4f4db575b5f))
- **oidc:** always log callback errors server-side; stop leaking log_detail in HTTPException body ([c433a06](https://github.com/bcit-tlu/hriv/commit/c433a06cfafc74a7496dd1be59c472d000a3ac2d))
- **oidc:** catch TimeoutException in startup connectivity probe ([fb89b66](https://github.com/bcit-tlu/hriv/commit/fb89b66e9de8f4a81a169161af534dc5124d6ac2))
- **oidc:** graceful error handling for unreachable IdP and sync chart init SQL ([bd3288b](https://github.com/bcit-tlu/hriv/commit/bd3288bc7f0bd09078304b14fd9a61c44be907a4))
- **oidc:** redirect to frontend with error codes instead of raw JSON (P20) ([1b56b17](https://github.com/bcit-tlu/hriv/commit/1b56b1742ff793770380a20afec37aa2c5750d99))
- **oidc:** use generic error detail, catch TimeoutException alongside ConnectError ([b0026ff](https://github.com/bcit-tlu/hriv/commit/b0026ff2b60e85dc6b49ee435976771182f5d561))
- only emit epoch-missing warning when JWT_SECRET was explicitly set ([ab017cf](https://github.com/bcit-tlu/hriv/commit/ab017cfd67edae57bf6a1a339d46e395e91f3ece))
- **otel,docker:** address Devin Review info findings on PR [#75](https://github.com/bcit-tlu/hriv/issues/75) ([19c853c](https://github.com/bcit-tlu/hriv/commit/19c853cf48d26f25a27b3b27491bf1643dd7fa8f))
- pass sort_order to CategoryTree and add cycle detection to reorder endpoint ([31f8dca](https://github.com/bcit-tlu/hriv/commit/31f8dca0e0e45b40ac2e426498d6b20a81bb711c))
- pass width/height/file_size in create_image endpoint ([078629d](https://github.com/bcit-tlu/hriv/commit/078629d1b7bf236b43c2692dd80bf1c12e5a4005))
- pin dev test dependency versions to match pyproject.toml ranges ([86e52ad](https://github.com/bcit-tlu/hriv/commit/86e52ad789dcd8608accd5726d903a9ca6f0c7a9))
- preserve admin_tasks directory during filesystem import restore ([48b2440](https://github.com/bcit-tlu/hriv/commit/48b2440ba0d501f2b15aef2d93b180c317d85d10))
- preserve oidc_subject in user export/import round-trips ([9bec1f5](https://github.com/bcit-tlu/hriv/commit/9bec1f5f7d09153e5646935025677344148c40c4))
- prevent deadlock in run_db_import by NULLing admin_tasks.created_by before DELETE FROM users ([0f9bff6](https://github.com/bcit-tlu/hriv/commit/0f9bff624252f87dc52566842387efe4864635fe))
- refresh task after rollback in error handlers to prevent MissingGreenlet ([3a2f70e](https://github.com/bcit-tlu/hriv/commit/3a2f70e2d53d34d41e9419a3151ea31d829f3d36))
- refresh task before cancel handlers to preserve log; scope created_by NULL ([40346db](https://github.com/bcit-tlu/hriv/commit/40346db6ee1fa77b8386280045f987780353f0aa))
- **release:** use rc1 prerelease format instead of rc.1 ([#166](https://github.com/bcit-tlu/hriv/issues/166)) ([277045b](https://github.com/bcit-tlu/hriv/commit/277045b79fdbc652ba1b9864de5fa0f591af324f))
- remove internal details from client-facing OIDC error responses ([98cc802](https://github.com/bcit-tlu/hriv/commit/98cc802ac6c42643115ac012456a2107a537611d))
- remove post-commit cancellation check from import runners ([8cca834](https://github.com/bcit-tlu/hriv/commit/8cca834d40698095fb0a09ea9ee9b9a3d432978c))
- remove post-restore cancellation check from run_files_import ([ad5a5fa](https://github.com/bcit-tlu/hriv/commit/ad5a5fa447b86eaf1caa6bb45775a221ea5fee38))
- rename JWT claim from 'iss' to '\_epoch' to avoid OIDC IdP conflict ([6b42aa5](https://github.com/bcit-tlu/hriv/commit/6b42aa594215a0b40fee9462371e848448179751))
- reset rate limit on successful login, close Redis client on ping failure ([9af8475](https://github.com/bcit-tlu/hriv/commit/9af8475a85680320221e3ebb4732a5b9a509d2fe))
- resolve stale metadata, overlay validation, and viewer re-creation ([#40](https://github.com/bcit-tlu/hriv/issues/40), [#41](https://github.com/bcit-tlu/hriv/issues/41), [#42](https://github.com/bcit-tlu/hriv/issues/42)) ([#123](https://github.com/bcit-tlu/hriv/issues/123)) ([32838ea](https://github.com/bcit-tlu/hriv/commit/32838eaa6f1ca9ac76989ca399658836141bd759))
- resolve stale UI and delayed visit-link after mutations ([5bb206f](https://github.com/bcit-tlu/hriv/commit/5bb206f06339c47eb4f753721b98dee33caa3ecc))
- scope created_by NULLing to current task only in run_db_import ([7d0bf2c](https://github.com/bcit-tlu/hriv/commit/7d0bf2c85121df5b62a2f277fa947f659c040d24))
- **tests:** mock pyvips for CI environments without libvips ([5a3071b](https://github.com/bcit-tlu/hriv/commit/5a3071bae5261a387fc6170e3095bd9ce1a3004b))
- **tests:** update migrations_bootstrap tests for legacy stamp interface ([243ccfc](https://github.com/bcit-tlu/hriv/commit/243ccfc8fb7b01d8c5a34d34db61f636ca4c35cd))
- update pre-existing tests for Phase 5 request param and version field ([50f3234](https://github.com/bcit-tlu/hriv/commit/50f323408ce55b1b15df81faa2db3157c21f453e))
- use backend instance epoch instead of sessionStorage for session invalidation ([d4c921f](https://github.com/bcit-tlu/hriv/commit/d4c921f440d67306bac1fb2534635d8aef2688bb))
- use BigInteger for file_size to support large pathology images (&gt;2GB) ([b61b4df](https://github.com/bcit-tlu/hriv/commit/b61b4dfa92d8d202d6c1e08a2fa83c19234bd49a))
- use client-side redirect for OIDC token delivery ([69e215a](https://github.com/bcit-tlu/hriv/commit/69e215a697c6a2ee4520414e59b7a27d760f2ea1))
- use urlparse for Redis URL in worker to handle auth and database ([f9a401a](https://github.com/bcit-tlu/hriv/commit/f9a401a8c55af8b181d511df96749ef820451c75))
- use uuid for import staging filenames to prevent collisions ([54ccd89](https://github.com/bcit-tlu/hriv/commit/54ccd89de104e575594213a79e41dcf300313235))
- use X-Forwarded-For for client IP, add TTL-based Redis retry backoff ([325d464](https://github.com/bcit-tlu/hriv/commit/325d464b9b7c37a54e49deec6e08480e017e3018))
- verbose archive output and responsive cancellation for filesystem export ([5ef2419](https://github.com/bcit-tlu/hriv/commit/5ef2419c288dbce0076566082f7d782e232e09f0)), closes [#97](https://github.com/bcit-tlu/hriv/issues/97) [#98](https://github.com/bcit-tlu/hriv/issues/98)
- wrap reset_login_rate_limit Redis call in try/except to prevent 500 on transient failure ([99f8565](https://github.com/bcit-tlu/hriv/commit/99f85659f8f00d80a6239727c95d967e38805317))
- write files export archive to /tmp before moving to \_TASKS_DIR ([88aaed7](https://github.com/bcit-tlu/hriv/commit/88aaed7bb3828dc1f2e2def9773eb9ce0a72f6d2))

### Performance Improvements

- isolate Poetry in builder venv to exclude it from runtime image ([fc6212b](https://github.com/bcit-tlu/hriv/commit/fc6212ba90f10c3fce21369455410c91651b5167))
- optimize backend Dockerfile with multi-stage build (1.03GB → 398MB) ([dceb4f3](https://github.com/bcit-tlu/hriv/commit/dceb4f3174e696353675cd6ef599cdc481e8a9d7))

## [0.7.0-rc](https://github.com/bcit-tlu/hriv/compare/backend-v0.6.0...backend-v0.7.0-rc) (2026-04-21)

### Features

- **versions:** auto-publish backup version via ConfigMap mount ([#155](https://github.com/bcit-tlu/hriv/issues/155)) ([0ce22ec](https://github.com/bcit-tlu/hriv/commit/0ce22ecc6ff0c5c48eb58402a81dff7c598e3d95))

### Bug Fixes

- **backend:** read FastAPI version from APP_VERSION env var ([#160](https://github.com/bcit-tlu/hriv/issues/160)) ([d637f0a](https://github.com/bcit-tlu/hriv/commit/d637f0a45525cc40febea6a39fb0e2a8c74616d7))

## [0.6.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.6.0-rc...backend-v0.6.0) (2026-04-21)

### Features

- gate footer versions to admins and surface per-component versions ([#149](https://github.com/bcit-tlu/hriv/issues/149)) ([#150](https://github.com/bcit-tlu/hriv/issues/150)) ([b3447dd](https://github.com/bcit-tlu/hriv/commit/b3447dd997a419485b17804b8823d0b0d3c06fda))

## [0.6.0-rc](https://github.com/bcit-tlu/hriv/compare/backend-v0.5.2-rc...backend-v0.6.0-rc) (2026-04-20)

### Features

- center-crop card thumbnails for recognisable image previews ([#140](https://github.com/bcit-tlu/hriv/issues/140)) ([ec9f31c](https://github.com/bcit-tlu/hriv/commit/ec9f31c3db00de849c66765b74c081794d6225df))

## [0.5.2-rc](https://github.com/bcit-tlu/hriv/compare/backend-v0.5.1...backend-v0.5.2-rc) (2026-04-20)

### Bug Fixes

- resolve stale metadata, overlay validation, and viewer re-creation ([#40](https://github.com/bcit-tlu/hriv/issues/40), [#41](https://github.com/bcit-tlu/hriv/issues/41), [#42](https://github.com/bcit-tlu/hriv/issues/42)) ([#123](https://github.com/bcit-tlu/hriv/issues/123)) ([32838ea](https://github.com/bcit-tlu/hriv/commit/32838eaa6f1ca9ac76989ca399658836141bd759))

## [0.5.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.5.0...backend-v0.5.1) (2026-04-18)

### Bug Fixes

- **admin_ops:** keep os.rename for same-fs sibling moves to preserve rollback safety ([c23d18a](https://github.com/bcit-tlu/hriv/commit/c23d18a45bff4a3eb9826c87460bbcae689bea8a))
- **admin_ops:** use shutil.move for cross-filesystem safe renames ([d611574](https://github.com/bcit-tlu/hriv/commit/d611574609f9477cb7e4137c12b6f70d0bdf4c43))
- **images:** atomic compare-and-swap for optimistic concurrency ([c32bd70](https://github.com/bcit-tlu/hriv/commit/c32bd7048dbb7c1a7beb9ab2ab9f40e7aacf7c99)), closes [#16](https://github.com/bcit-tlu/hriv/issues/16)
- **middleware:** make audit-log path exclusions configurable ([30fad53](https://github.com/bcit-tlu/hriv/commit/30fad532464ef3c2aafb15f3dec74611981a5264))
- **oidc:** always log callback errors server-side; stop leaking log_detail in HTTPException body ([c433a06](https://github.com/bcit-tlu/hriv/commit/c433a06cfafc74a7496dd1be59c472d000a3ac2d))
- **oidc:** redirect to frontend with error codes instead of raw JSON (P20) ([1b56b17](https://github.com/bcit-tlu/hriv/commit/1b56b1742ff793770380a20afec37aa2c5750d99))

## [0.5.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.4.1...backend-v0.5.0) (2026-04-18)

### Features

- **admin:** auto-scroll log viewer, byte-based export progress, force-cancel fix ([3a4d240](https://github.com/bcit-tlu/hriv/commit/3a4d24095b96f1ad0c6dfef963d24a83c5e702c2))

### Bug Fixes

- **admin:** allow force-cancel and reconcile orphaned admin tasks on startup ([f6b5434](https://github.com/bcit-tlu/hriv/commit/f6b5434f421f6b348827ec5c07c97daefb708e56))
- **admin:** format leftover queue entries as 'adding &lt;name&gt;' not tuples ([6e4a774](https://github.com/bcit-tlu/hriv/commit/6e4a774c91965968c1778ec2e901e7f16af6b099))

## [0.4.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.4.0...backend-v0.4.1) (2026-04-18)

### Bug Fixes

- handle poll_task exceptions separately from cancellation, improve cancel test ([1d7fca6](https://github.com/bcit-tlu/hriv/commit/1d7fca609328fc059048e800a1d205fde248cf1f))
- verbose archive output and responsive cancellation for filesystem export ([5ef2419](https://github.com/bcit-tlu/hriv/commit/5ef2419c288dbce0076566082f7d782e232e09f0)), closes [#97](https://github.com/bcit-tlu/hriv/issues/97) [#98](https://github.com/bcit-tlu/hriv/issues/98)

## [0.4.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.3.1...backend-v0.4.0) (2026-04-18)

### Features

- add server-side concurrency guard for background admin tasks ([c47b775](https://github.com/bcit-tlu/hriv/commit/c47b775f0dcd4449235bc67c1979b3209588f23d))
- add task cancellation with cancel button in UI ([1a60d7d](https://github.com/bcit-tlu/hriv/commit/1a60d7dfc79b90de07f7b69510f8e4128d15f339))
- decouple admin import/export into background tasks with snackbar notifications ([374a197](https://github.com/bcit-tlu/hriv/commit/374a197318125f062b5ee214b964935cffc8b80a))

### Bug Fixes

- add session.rollback() before error handlers in single-session task runners ([7df7361](https://github.com/bcit-tlu/hriv/commit/7df7361c9da906ee1014a59340172fcbae4f788b))
- check for cancellation after long-running operations in all task runners ([4408653](https://github.com/bcit-tlu/hriv/commit/44086533f4d791166a2b736b654fc6b6c3b430e7))
- check for pre-start cancellation in all 4 background task runners ([5c0084d](https://github.com/bcit-tlu/hriv/commit/5c0084db7f082c7b44aeaefef4a77bac08d2dbfa))
- clean up temp file in run_files_export on cancellation/error ([52b1936](https://github.com/bcit-tlu/hriv/commit/52b1936f5da03a256e4fecc95b07da21056b16c6))
- correct misleading rollback message and clean up leaked files on task creation failure ([34cc9d9](https://github.com/bcit-tlu/hriv/commit/34cc9d9f960448d8911391430f16301feada026f))
- exclude admin_tasks/ from filesystem export archive ([2127d6f](https://github.com/bcit-tlu/hriv/commit/2127d6f8d2e796b4fad27a5f82f274235e0a78e6))
- exclude admin_tasks/ from legacy sync filesystem export endpoint ([8b0fd6f](https://github.com/bcit-tlu/hriv/commit/8b0fd6f35050782cc27eb3602f4c8090416c98c4))
- make db import atomic and use token-based download auth ([b65cc80](https://github.com/bcit-tlu/hriv/commit/b65cc805c2ba924b307d01ab1b93262db8041a30))
- move admin_tasks shelter inside try block to prevent data loss ([5596f6f](https://github.com/bcit-tlu/hriv/commit/5596f6f5032d78727c0c6f62ccf074cecf47279e))
- move admin_tasks.created_by NULL to status_session to prevent deadlock ([829e9f6](https://github.com/bcit-tlu/hriv/commit/829e9f6e58977f79481f8faa89e5cde2b6bb08a1))
- preserve admin_tasks directory during filesystem import restore ([48b2440](https://github.com/bcit-tlu/hriv/commit/48b2440ba0d501f2b15aef2d93b180c317d85d10))
- preserve oidc_subject in user export/import round-trips ([9bec1f5](https://github.com/bcit-tlu/hriv/commit/9bec1f5f7d09153e5646935025677344148c40c4))
- prevent deadlock in run_db_import by NULLing admin_tasks.created_by before DELETE FROM users ([0f9bff6](https://github.com/bcit-tlu/hriv/commit/0f9bff624252f87dc52566842387efe4864635fe))
- refresh task after rollback in error handlers to prevent MissingGreenlet ([3a2f70e](https://github.com/bcit-tlu/hriv/commit/3a2f70e2d53d34d41e9419a3151ea31d829f3d36))
- refresh task before cancel handlers to preserve log; scope created_by NULL ([40346db](https://github.com/bcit-tlu/hriv/commit/40346db6ee1fa77b8386280045f987780353f0aa))
- remove post-commit cancellation check from import runners ([8cca834](https://github.com/bcit-tlu/hriv/commit/8cca834d40698095fb0a09ea9ee9b9a3d432978c))
- remove post-restore cancellation check from run_files_import ([ad5a5fa](https://github.com/bcit-tlu/hriv/commit/ad5a5fa447b86eaf1caa6bb45775a221ea5fee38))
- scope created_by NULLing to current task only in run_db_import ([7d0bf2c](https://github.com/bcit-tlu/hriv/commit/7d0bf2c85121df5b62a2f277fa947f659c040d24))
- use uuid for import staging filenames to prevent collisions ([54ccd89](https://github.com/bcit-tlu/hriv/commit/54ccd89de104e575594213a79e41dcf300313235))
- write files export archive to /tmp before moving to \_TASKS_DIR ([88aaed7](https://github.com/bcit-tlu/hriv/commit/88aaed7bb3828dc1f2e2def9773eb9ce0a72f6d2))

## [0.3.1](https://github.com/bcit-tlu/hriv/compare/backend-v0.3.0...backend-v0.3.1) (2026-04-17)

### Bug Fixes

- **backend:** handle empty alembic_version left by failed prior migration ([a8c910b](https://github.com/bcit-tlu/hriv/commit/a8c910b452107879ba9e9325e2cae48f73b2c8b0))
- **backend:** restore legacy-schema stamp in Alembic bootstrap ([1fb998f](https://github.com/bcit-tlu/hriv/commit/1fb998fa649a9fafd915442bfb7bf7ea4e00e738))
- **backend:** stamp baseline revision instead of head for legacy DBs ([e8ee93c](https://github.com/bcit-tlu/hriv/commit/e8ee93c79852c92c844cf84aeba1edefd86657fc))
- **backend:** update log message to reflect both legacy detection cases ([a9e55e7](https://github.com/bcit-tlu/hriv/commit/a9e55e7dbc82e46fbf053f01aa14a595f7a9c024))

## [0.3.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.2.0...backend-v0.3.0) (2026-04-17)

### Features

- **auth:** enforce JWT_SECRET via REQUIRE_JWT_SECRET flag ([6106b03](https://github.com/bcit-tlu/hriv/commit/6106b03482b19e6c538bb3773b3b860117b1eafa))
- **auth:** enforce JWT_SECRET via REQUIRE_JWT_SECRET flag ([d9ba89d](https://github.com/bcit-tlu/hriv/commit/d9ba89da7f8e58f05bc1e52fe6cd79bd513e0973))
- **backend:** adopt Alembic for database migrations ([68685c2](https://github.com/bcit-tlu/hriv/commit/68685c23f50f060fdef18854c77b8a7039b77117))
- **backend:** adopt Alembic for database migrations ([72d8115](https://github.com/bcit-tlu/hriv/commit/72d811577e58b8a190f18e93449d2f0ca8b63353))
- **backend:** wrap uvicorn with opentelemetry-instrument in production ([0e7b7e7](https://github.com/bcit-tlu/hriv/commit/0e7b7e7a639bb8fb39db5a8de1c4eb53aae99f9d))

### Bug Fixes

- **backend:** align Alembic baseline with SQLAlchemy model nullability/indexes ([9e594e3](https://github.com/bcit-tlu/hriv/commit/9e594e34356667ce09ce5354b8a53098feb07829))
- **backend:** align Alembic baseline with SQLAlchemy model nullability/indexes ([ba7c746](https://github.com/bcit-tlu/hriv/commit/ba7c7463d0398fae4c7c9927b82e271d3b18f91c))
- **backend:** async advisory lock + name remaining status indexes ([97eb523](https://github.com/bcit-tlu/hriv/commit/97eb5235bbe61ec2839fb833e837ba687fbc63bc))
- **backend:** async advisory lock + name remaining status indexes ([2e93f70](https://github.com/bcit-tlu/hriv/commit/2e93f7049db59fe9f0c7cab685b96b4cbc9c3a13))
- **backend:** clean up merge markers in README + stamp specific baseline ([92c706a](https://github.com/bcit-tlu/hriv/commit/92c706a8fc9ff4480597953765732de1b4620fc1))
- **backend:** clean up merge markers in README + stamp specific baseline ([d9752a0](https://github.com/bcit-tlu/hriv/commit/d9752a04c2c682d11e56482b4c9fb85983fc58e1))
- **backend:** dedupe COPY and OpenTelemetry deps, restore legacy-stamp branch ([3dc2bfc](https://github.com/bcit-tlu/hriv/commit/3dc2bfc2524b12fa337cd0aa26e46f1000e1542d))
- **backend:** disable OTEL exporters by default in Docker image ([24baf4f](https://github.com/bcit-tlu/hriv/commit/24baf4f3af1e947c49b75cb088aa693979e4e40d))
- **backend:** offload Alembic to worker thread + align server_defaults ([1778bb9](https://github.com/bcit-tlu/hriv/commit/1778bb93172cc9f093383b4401b600934917f6db))
- **backend:** offload Alembic to worker thread + align server_defaults ([dd51d7f](https://github.com/bcit-tlu/hriv/commit/dd51d7f7788df0ba13c704a4a7e48bdc53d47247))
- **backend:** pg_advisory_lock bootstrap + name indexes to match baseline ([1abdf82](https://github.com/bcit-tlu/hriv/commit/1abdf82eb302375c9b59877bf438dd06829281ee))
- **backend:** pg_advisory_lock bootstrap + name indexes to match baseline ([f6549be](https://github.com/bcit-tlu/hriv/commit/f6549bef8c98abce2615f4eefb37183a75bcb65f))
- **backend:** run 'upgrade head' after stamping baseline on legacy DBs ([2040d7b](https://github.com/bcit-tlu/hriv/commit/2040d7b1cc251cc299f97aba5ac1e331d2f9617e))
- **backend:** run 'upgrade head' after stamping baseline on legacy DBs ([1f5aabc](https://github.com/bcit-tlu/hriv/commit/1f5aabc398d4140111bdd1933b605753b2358212))
- **backend:** use --workers 1 in prod Dockerfile for OTEL fork safety ([e0636a8](https://github.com/bcit-tlu/hriv/commit/e0636a825327c8af7cfd0003222cedcb3d6e86f5))
- **migrations:** run advisory-lock connection with AUTOCOMMIT isolation ([10bdd8e](https://github.com/bcit-tlu/hriv/commit/10bdd8eb87b5104633de47a804418ce29878bb88))
- **migrations:** run advisory-lock connection with AUTOCOMMIT isolation ([3e91748](https://github.com/bcit-tlu/hriv/commit/3e91748c8b2f930cb31a04b60009d7e4369720c9))
- **otel,docker:** address Devin Review info findings on PR [#75](https://github.com/bcit-tlu/hriv/issues/75) ([19c853c](https://github.com/bcit-tlu/hriv/commit/19c853cf48d26f25a27b3b27491bf1643dd7fa8f))
- **tests:** update migrations_bootstrap tests for legacy stamp interface ([243ccfc](https://github.com/bcit-tlu/hriv/commit/243ccfc8fb7b01d8c5a34d34db61f636ca4c35cd))

## [0.2.0](https://github.com/bcit-tlu/hriv/compare/backend-v0.1.0...backend-v0.2.0) (2026-04-15)

### Features

- add bulk edit capability to Images page ([baeccee](https://github.com/bcit-tlu/hriv/commit/baeccee2723beca6de143e25572c4578cd7ec980))
- add bulk image import capability for admin role ([834f550](https://github.com/bcit-tlu/hriv/commit/834f55000987c3e4667c17af38e40e15ab8c89c3))
- add drag-and-drop reordering to Manage Categories dialog ([444ec21](https://github.com/bcit-tlu/hriv/commit/444ec21c30df24370d44eada69b60518d64a6b83))
- add filesystem snapshot export/import and source_images to DB backup ([e764a6a](https://github.com/bcit-tlu/hriv/commit/e764a6a99a9999e67b80c14d58dfca554dd1e2c3))
- add processing progress percentage to snackbar ([5c7197b](https://github.com/bcit-tlu/hriv/commit/5c7197b3b0c5f04058f39f23a134a4bda2b83d09))
- add Report Issue modal and version footer ([82fa81f](https://github.com/bcit-tlu/hriv/commit/82fa81fdfe7b61572b55c777715cb3dd68b43f4f))
- add server-side filtering of hidden categories for student role ([963853f](https://github.com/bcit-tlu/hriv/commit/963853fc927424a97b0817f337918aa94f872418))
- add structured JSON logging to backend processing pipeline ([c6b4390](https://github.com/bcit-tlu/hriv/commit/c6b4390529139a3ac94f851fcb3e31e8948ddbd3))
- add TIFF file support with large file upload handling ([04b57a1](https://github.com/bcit-tlu/hriv/commit/04b57a1a42e2bdf37f13f67194234c4b20b95a64))
- **ci:** switch to per-component Release Please packages for independent versioning ([de8ff81](https://github.com/bcit-tlu/hriv/commit/de8ff8108da1d4a8af08cc4017de251435d700ba))
- convert image active status from string to boolean with role-based visibility ([2e9f5fa](https://github.com/bcit-tlu/hriv/commit/2e9f5faabe0e2e043375d8fdef2397ec46512cd9))
- display image dimensions and file size on image cards ([8f1b244](https://github.com/bcit-tlu/hriv/commit/8f1b2447e5981d1bcb14929e503ffed2b4790365))
- frontend design tweaks – breadcrumbs, metadata, toolbars, page styling ([39d7cce](https://github.com/bcit-tlu/hriv/commit/39d7cce036b16a78bec201f3640b4a8a33e07126))
- granular progress tracking via pyvips eval signals and status messages ([571b268](https://github.com/bcit-tlu/hriv/commit/571b268fddf9340b138b310fc8bdbf7d72ac57be))
- mirror Add Image fields in Bulk Import modal via shared ImageMetadataFields component ([6a73c6b](https://github.com/bcit-tlu/hriv/commit/6a73c6bd65cfa7467bbb789ae234f53a3ac53fa8))
- Phase 4 — Performance (nginx tile sidecar + optimised category tree) ([afd9912](https://github.com/bcit-tlu/hriv/commit/afd99122ebdf1fc43eb20bd898d28743d2f085c5))
- Phase 5 — Refinements (optimistic concurrency, task queue, rate limiting) ([178de9c](https://github.com/bcit-tlu/hriv/commit/178de9cb51a476ebdc0942178a755783d2cc0e42))
- reduce health check log noise in local dev ([537a3ee](https://github.com/bcit-tlu/hriv/commit/537a3ee6cab543f168c993c06516ba5ac8272ad0))
- standardize program selection across Upload Image and Bulk Edit modals ([2d68233](https://github.com/bcit-tlu/hriv/commit/2d682335a5ad3443af81b41d3645308e5d1058f0))

### Bug Fixes

- add active param to SourceImage model, upload endpoint, and processing ([0723e8c](https://github.com/bcit-tlu/hriv/commit/0723e8c8620fb5ea6a66297c8fa0f8be3bd5d46d))
- add progress and file_size to admin test mock ([fe7b21c](https://github.com/bcit-tlu/hriv/commit/fe7b21c964effe520a22238eb59a4b01fea27584))
- add redis as explicit dependency in pyproject.toml ([a382f4f](https://github.com/bcit-tlu/hriv/commit/a382f4fd2fdf4cc1f75b434b8055ad17c96a3a1e))
- address Devin Review findings — sidecar placement + 304 headers ([e325b66](https://github.com/bcit-tlu/hriv/commit/e325b666350ae65287ca15c68cd3af1b558ca21d))
- address review concerns - atomic counters, failure detection, category validation ([c975de0](https://github.com/bcit-tlu/hriv/commit/c975de0dd22c2e45448025b0d31fa6b7f6017607))
- address review findings — revert arq in bulk import, fix stale version on clear overlays ([3fc53c0](https://github.com/bcit-tlu/hriv/commit/3fc53c08648ca17c49a37190b273ea6c8359bc36))
- allow students to read programs (GET endpoints) ([e5153c3](https://github.com/bcit-tlu/hriv/commit/e5153c3732f6bc04ac80625491320b23f6a1c2f8))
- assign tmp_path before chunked read loop to prevent temp file leak on error ([c03b8df](https://github.com/bcit-tlu/hriv/commit/c03b8df35339f988b05c8d94ba3cba95e76141ec))
- **auth:** derive jwt_instance_epoch from JWT_SECRET for multi-worker consistency ([3c26b2d](https://github.com/bcit-tlu/hriv/commit/3c26b2d69fee25fc27ea2e6c45ac1b3ca1233024))
- **backend:** address Devin Review findings for PR [#95](https://github.com/bcit-tlu/hriv/issues/95) ([677a0e6](https://github.com/bcit-tlu/hriv/commit/677a0e6415a286291a556443caa6f5a21687076d))
- broaden file cleanup to catch all exceptions, not just HTTPException ([e9882a0](https://github.com/bcit-tlu/hriv/commit/e9882a0616089890cb825ac97b86d6857878ebdf))
- bump version in bulk_update, wrap rate_limit Redis ops in try/except ([3450ed6](https://github.com/bcit-tlu/hriv/commit/3450ed65953dc61df0d28c09da7ea70f4db864c5))
- **chart:** update workload URLs to .latest.ltc.bcit.ca; add epoch derivation tests ([5155709](https://github.com/bcit-tlu/hriv/commit/515570941ad9e43c3c9b64387dab33806230d120))
- clarify login failure log message for missing password_hash case ([0e2c101](https://github.com/bcit-tlu/hriv/commit/0e2c101b51f2681e7c20180f6dd042bd93713f80))
- copy arq CLI binary into runtime image for worker container ([d9a5cf8](https://github.com/bcit-tlu/hriv/commit/d9a5cf87bede6afac08dcbc2227b939e4c4dd5b8))
- eagerly load programs relationship before assignment to prevent MissingGreenlet error ([3ab414f](https://github.com/bcit-tlu/hriv/commit/3ab414fe5636069d648fd640b4a38f63d21cdb68))
- escape &lt; as \u003c in inline script to prevent &lt;/script&gt; injection ([6823954](https://github.com/bcit-tlu/hriv/commit/68239546e8ad49e62fbde3e5bcdac4310879422c))
- escape interpolated values in OIDC redirect HTML to prevent XSS ([80f5199](https://github.com/bcit-tlu/hriv/commit/80f5199068d7e3cb4c71bfaf9db66024565d3b49))
- grant instructor role access to bulk import endpoints and update docs ([b9173ec](https://github.com/bcit-tlu/hriv/commit/b9173ecc597aaac6cfe32161777d1033f8af9f34))
- grant instructor role access to programs and announcement backend endpoints ([07fc154](https://github.com/bcit-tlu/hriv/commit/07fc154f7aadaabb297add62fdf30ebd4c7504de))
- handle multi-value If-None-Match header per RFC 7232 §3.2 ([e0d1fee](https://github.com/bcit-tlu/hriv/commit/e0d1fee9aa9069fa857ef9e94a0241e3d2324083))
- handle unhandled \_process_one exceptions and clean up orphaned files ([e7de66d](https://github.com/bcit-tlu/hriv/commit/e7de66dacdc62e9f071dad1287dbe6f4f3a993a3))
- improve OIDC callback debug logging for IdP claim troubleshooting ([f7332dd](https://github.com/bcit-tlu/hriv/commit/f7332dd36706ebb39def9aafd3a62e0fe84aa4f0))
- include progress and file_size in admin export/import round-trip ([bad7b1f](https://github.com/bcit-tlu/hriv/commit/bad7b1f2d0c158fa75d1431e3e13430cead5390f))
- include sort_order in admin export/import for categories ([fff00c0](https://github.com/bcit-tlu/hriv/commit/fff00c0e163b727006dc55f405fc004411fd6296))
- initialize structured logging in arq worker process ([6656c1e](https://github.com/bcit-tlu/hriv/commit/6656c1e1b123b22e9e874f8c3e59c7f5a092d9b7))
- key rate limiter on IP+email composite to prevent shared-IP bypass ([468ab40](https://github.com/bcit-tlu/hriv/commit/468ab407d28698de3bf27e5d21d68de57736bfd2))
- move instance epoch into AuthSettings for multi-worker compatibility ([74a875a](https://github.com/bcit-tlu/hriv/commit/74a875a5e84cd3d7a2b7943737eff4f4db575b5f))
- move PATCH /bulk before /{image_id} to fix route ordering ([6eae2a8](https://github.com/bcit-tlu/hriv/commit/6eae2a8eff7a1df7b2aacf9369416cb253cbb3d1))
- move setup_logging() into lifespan to run after uvicorn init ([110b222](https://github.com/bcit-tlu/hriv/commit/110b2223c81dbfc48e5db37f50966b8ae5ded162))
- **oidc:** catch TimeoutException in startup connectivity probe ([fb89b66](https://github.com/bcit-tlu/hriv/commit/fb89b66e9de8f4a81a169161af534dc5124d6ac2))
- **oidc:** graceful error handling for unreachable IdP and sync chart init SQL ([bd3288b](https://github.com/bcit-tlu/hriv/commit/bd3288bc7f0bd09078304b14fd9a61c44be907a4))
- **oidc:** use generic error detail, catch TimeoutException alongside ConnectError ([b0026ff](https://github.com/bcit-tlu/hriv/commit/b0026ff2b60e85dc6b49ee435976771182f5d561))
- only emit epoch-missing warning when JWT_SECRET was explicitly set ([ab017cf](https://github.com/bcit-tlu/hriv/commit/ab017cfd67edae57bf6a1a339d46e395e91f3ece))
- pass sort_order to CategoryTree and add cycle detection to reorder endpoint ([31f8dca](https://github.com/bcit-tlu/hriv/commit/31f8dca0e0e45b40ac2e426498d6b20a81bb711c))
- pass width/height/file_size in create_image endpoint ([078629d](https://github.com/bcit-tlu/hriv/commit/078629d1b7bf236b43c2692dd80bf1c12e5a4005))
- pin dev test dependency versions to match pyproject.toml ranges ([86e52ad](https://github.com/bcit-tlu/hriv/commit/86e52ad789dcd8608accd5726d903a9ca6f0c7a9))
- reject scoped JWTs (e.g. file-export) from Bearer auth ([f4ab2ca](https://github.com/bcit-tlu/hriv/commit/f4ab2ca979e4a8e321d1102bd729be0660cb82f6))
- remove internal details from client-facing OIDC error responses ([98cc802](https://github.com/bcit-tlu/hriv/commit/98cc802ac6c42643115ac012456a2107a537611d))
- rename JWT claim from 'iss' to '\_epoch' to avoid OIDC IdP conflict ([6b42aa5](https://github.com/bcit-tlu/hriv/commit/6b42aa594215a0b40fee9462371e848448179751))
- replace \_time_mod.time() with datetime.now(timezone.utc).timestamp() ([9725d7e](https://github.com/bcit-tlu/hriv/commit/9725d7ee9650db04979087133d61f5435c66d483))
- replace extra-keys allowlist with auto-capture, rename filename to original_filename ([fa8519d](https://github.com/bcit-tlu/hriv/commit/fa8519d2e150eae42aed4cdbe5fb202194b9564e))
- reset rate limit on successful login, close Redis client on ping failure ([9af8475](https://github.com/bcit-tlu/hriv/commit/9af8475a85680320221e3ebb4732a5b9a509d2fe))
- resolve stale UI and delayed visit-link after mutations ([5bb206f](https://github.com/bcit-tlu/hriv/commit/5bb206f06339c47eb4f753721b98dee33caa3ecc))
- **tests:** mock pyvips for CI environments without libvips ([5a3071b](https://github.com/bcit-tlu/hriv/commit/5a3071bae5261a387fc6170e3095bd9ce1a3004b))
- update pre-existing tests for Phase 5 request param and version field ([50f3234](https://github.com/bcit-tlu/hriv/commit/50f323408ce55b1b15df81faa2db3157c21f453e))
- update processing.py to use active=True instead of status='active' ([738a09c](https://github.com/bcit-tlu/hriv/commit/738a09c08ff809102349a04956ff5c48da980392))
- use Annotated[] for validation_alias to suppress Pydantic warning ([85d96e6](https://github.com/bcit-tlu/hriv/commit/85d96e697a67db9c88609241b7f19cacdbaaaf7b))
- use atomic JSONB concatenation for errors field to prevent race condition ([3961a88](https://github.com/bcit-tlu/hriv/commit/3961a889555d73e35481ea331fc8edd1ebae2904))
- use backend instance epoch instead of sessionStorage for session invalidation ([d4c921f](https://github.com/bcit-tlu/hriv/commit/d4c921f440d67306bac1fb2534635d8aef2688bb))
- use BigInteger for file_size to support large pathology images (&gt;2GB) ([b61b4df](https://github.com/bcit-tlu/hriv/commit/b61b4dfa92d8d202d6c1e08a2fa83c19234bd49a))
- use client-side redirect for OIDC token delivery ([69e215a](https://github.com/bcit-tlu/hriv/commit/69e215a697c6a2ee4520414e59b7a27d760f2ea1))
- use set() for duplicate ID handling in bulk endpoints ([6c75976](https://github.com/bcit-tlu/hriv/commit/6c75976cf884be4e47d48a103af05815ac0cb452))
- use signed JWT for download tokens to support multi-worker deployment ([c26a470](https://github.com/bcit-tlu/hriv/commit/c26a47076b10c4169f3249e2b6ae48432529eabb))
- use urlparse for Redis URL in worker to handle auth and database ([f9a401a](https://github.com/bcit-tlu/hriv/commit/f9a401a8c55af8b181d511df96749ef820451c75))
- use X-Forwarded-For for client IP, add TTL-based Redis retry backoff ([325d464](https://github.com/bcit-tlu/hriv/commit/325d464b9b7c37a54e49deec6e08480e017e3018))
- wrap reset_login_rate_limit Redis call in try/except to prevent 500 on transient failure ([99f8565](https://github.com/bcit-tlu/hriv/commit/99f85659f8f00d80a6239727c95d967e38805317))
- wrap temp file lifecycle in try/finally to prevent leak when zip streaming fails ([7c3dd40](https://github.com/bcit-tlu/hriv/commit/7c3dd40bda6877935408d9fecac9879e9a9ede8c))

### Performance Improvements

- isolate Poetry in builder venv to exclude it from runtime image ([fc6212b](https://github.com/bcit-tlu/hriv/commit/fc6212ba90f10c3fce21369455410c91651b5167))
- optimize backend Dockerfile with multi-stage build (1.03GB → 398MB) ([dceb4f3](https://github.com/bcit-tlu/hriv/commit/dceb4f3174e696353675cd6ef599cdc481e8a9d7))
