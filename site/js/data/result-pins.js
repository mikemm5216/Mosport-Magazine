/*
 * B-side trust root for official results (mosport-b/game-result@1).
 *
 * A result projection is shown only when its canonical SHA-256, computed by B,
 * equals the digest pinned here for the same NBA game id, with the same A receipt
 * reference. A pin is added only by a reviewed PR from an A-verified receipt
 * (NBA #174: OFFICIAL_FINAL_VERIFIED + SCORE_MATCH). A payload's own hash or
 * eligibility claim is never trusted.
 *
 *   'NBA_GAME_ID': { digest: '<sha256 of canonical projection>', receiptRef: '<A receipt id>' }
 */
(function (root) {
  'use strict';
  /* Canonical analysis envelope with postgame set to null. Append-only. */
  var pregamePins = Object.freeze({
    '0022600274': '2f2c81255e42804d7394c41b86fbb8f9a8c6d5e32911e2899b8f439784113218',
    '0022600305': '9747cbb097f869b9c43949442943bfa134957f25fe140bb9b0fe713da9892a89',
    '0022600303': 'd2aa4cb8abc6ea79ad7107a659ccf8602f12e5e903e7d964228a9195d09c1304',
    '0022600302': 'ddb55c4be74ad898fe3e3451e3d7bcae38b23e27b78b91a5d1ed5946f1855fe8',
    '0022600304': '7c939c3ac321924722532ce07324f63ae3123419b0e76cf2e1a86ef522756138',
    '0022600306': '655c925c446a362f5c92beaa50d579a785accffc41c6870e7d248470616dc88a',
    '0022600307': 'b7d62be13d386929cefd346417f7d87e6cc6b5a6af08fbec8379cf4ec4de6b0a',
    '0022600308': 'b0aa9d944e330bf7157331500ba6761c91ea414e610f6a89b732c0aae29dc388',
    '0022600309': '2f9e25d69ec881501769403e1749571952e0ba24bbb8beee8d70798ef6f9e9fc',
    '0022600310': 'abd28a4d04bc1e4a3ff996ad0ee4c03fe6ae843cbb063e8d092be59d3638ce44',
    '0022600311': '264af413164f52fabce35e2a893428dba249cadbe82166a8d839c7a651bc403b',
    '0022600312': 'b7ac5583f897cb8322cbc62a0ad8dac2059cfab4b50dfc9e76c09a303cd185e2',
    '0022600313': 'd3e1d3ced4625a621c7920be6e5bf6349892fee44947d03899c38c7eea0c8c32',
    '0022600314': '70518702d6ed712dd48c3497c3b53b9824bd9926340c25c205403cbecaf0d0f8',
    '0022600315': 'e4a567ed51d15683bdb280978750fabd69002f47a254e231c5edae499c428a3f',
    '0022600316': '21ab2cc483c3c9fe6c09d3833fbbae8a7b19aed1638eab2dd936d178c2e69e25',
    '0022600317': '47af297f4825c78f85fbc3313270cc8f6a056ff7369bef099c261f934ffcd7ec',
    '0022600318': '811da1d7c7035d27737ebf8fee42bd94237f4e36d3b73334ed93b51815e55fcb',
    '0022600320': 'a57a3ad3b657eca8d9dd6e626cb6f39a0b625db01ef6ef356748dd078690e2ec',
    '0022600319': 'c226dcf8e4869ad997f68356ef9e790fdc194672aa2dadb3bb19d43f8373435e',
    '0022600321': '035c7b7d6ff0b0c6a44a63adbf3d486c9f2f99297c5f62387c4b466695775946',
    '0022600322': '5d0c3b115a0bddb242a6a72d66e815113669d7a69d973d50d0df03a7fa5a6fb9',
    '0022600323': '54aceb11b2c3b18d75586c47f719786aa6f2c6118cdcb426894555ea309c625d',
    '0022600324': 'fbeb9f8005e6e1f968bb3a05d76345aed927f1b51689b2ec7c59816120733e1b',
    '0022600326': '18dbf4eee9904910e15d467d7f8dce0c160f1cceedffaff1a3d8726dd45e178d',
    '0022600325': '2ea319f3781047d7066fa4d727201da8196adaded4011012d5aea88b458aaac7',
    '0022600327': 'f62cd68bfab84603a2eb9871dc8f6bc90afb3dc540fe1022514d502ee3bb8fef',
    '0022600328': '4911c5e2e474ca41050ccfcedac7d65d0c1230797914de61384f695d7a897c44',
    '0022600329': '0cdd92462e3e040f9a6b16faaedfc69e8b14c98b6242f190a0bda32f9498a39c',
    '0022600331': 'feab0586c8c7077bd5f62d996a094a9fc0f8e99b97610eedab59c4de7b39ed13',
    '0022600330': '9de22ba73f3e8b90b47445372bb8a821e52156776a07333dd0c0cb79fd0984af',
    '0022600332': '79f0e0fb4af59f99dc0eda10a5ee5ee4c45d630d4a61572188387b35e7110639',
    '0022600333': '7418da36c50f2fe4db6632ac02c1205b99ceceb1eb276654b8581b8e16c166f9',
    '0022600336': '6a7e97ab77a2d4779432c639e44bfd1c9df8d1a97f836e77d5930870a3c80e4b',
    '0022600339': '7b116c469cd9d499d236dc74a8442ee9b3e673c16e2f522ea8c980212822d4e0',
    '0022600334': 'a7bb328425dbf2d707a1422dcf59c96e26f51b57e09c0d2600dfa9cc5f7748c3',
    '0022600335': '7cd215ddc9e61127dd9406185fc1265a1f75f817d1e72c9471544764b939062f',
    '0022600337': '44b4e768aabaa80ef344c411b09894bebabb5a73b1fe9b752318faa0c3df5bdc',
    '0022600338': '396873c9bad78612c7dc519fd3e5815fa6adc0b1a62a7da12871b3eedd309889',
    '0022600340': '1e326790eab695912a4847c425eab27238f5671a8f1da3aed5121792b0f13a03',
    '0022601202': '880f3f72b1af54fcd1bb17bd74c59749ab742daabe8a8f3933370e17e6bbebda',
    '0022601203': '8fec006d76bf7af28cf9fc3f364577fb06c41cbfc329e2edd2d63937a4f53a67',
    '0022601204': 'e9f00348a2724e618d6239c3053eaa7588b2d5c5bd4891378a3b69c31f851781',
    '0022601201': '58424379683d532f876aa2ff3b04bbf09f8e9baa484a3cda33fb9cb70dface7a'
  });
  var pins = Object.freeze({
    /* NBA #171 / #174: A receipt revision 1 (mosport-a/nba-official-result@1, NBA main 1c8bf31),
       NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. Digest independently recomputed (#171 7058351609;
       Magazine #19 7058353321). */
    '0022600051': Object.freeze({ digest: '370e676a592aa02547f5d7fd80e80d0f4156db9c02e5fb127f1160c8bfee864d', receiptRef: 'NBA-0022600051-R1' }),
    /* NBA #171 / #174: three independently verified 2026-11-27 ET A R1 receipts. */
    '0022600064': Object.freeze({ digest: 'c9cf7cc5b7c06fbe50646190801b9d5622e4437816f667ff9cfaa8167019c364', receiptRef: 'NBA-0022600064-R1' }),
    '0022600068': Object.freeze({ digest: '67ac18a00702ad90150f1d5ae7a43d8458349006e99c87d8cda88492a8c980a7', receiptRef: 'NBA-0022600068-R1' }),
    '0022600071': Object.freeze({ digest: '7331b8e3c185d410f0758d5e4b59b218efcd3381a4d2e6b3288e6e39abdf1c6b', receiptRef: 'NBA-0022600071-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-27: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600065': Object.freeze({ digest: 'c82d933330615ec07ba293be882f3632b67a06bbff8e0422a48aa16e5a171917', receiptRef: 'MAG-AUTO-0022600065-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-27: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600066': Object.freeze({ digest: 'f3f9208dc66aec5cda87ac3967b4a543b8d6ce3633bd692703d4600c185bf778', receiptRef: 'MAG-AUTO-0022600066-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-27: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600067': Object.freeze({ digest: '4f16f960004912d0434705eb0de7c360bbabcfcf0c1201c6794bc23933444ca2', receiptRef: 'MAG-AUTO-0022600067-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-27: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600069': Object.freeze({ digest: '1b1efa188ba9b7f1c0196b625ce7350db3404df863b4cf60efaa4816160ffd8f', receiptRef: 'MAG-AUTO-0022600069-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-27: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600070': Object.freeze({ digest: '3d8c1b804d416afd96acaa00a5590ce527bbaf82f1816e70c2d18ae040a38559', receiptRef: 'MAG-AUTO-0022600070-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-27: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600072': Object.freeze({ digest: '4a8999291ef97ef894c6ecc2cffc6405849edb321af6d8f4cce5393ce1d26851', receiptRef: 'MAG-AUTO-0022600072-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-27: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600074': Object.freeze({ digest: '4ee409699c6ba8006bcfb4b30545206cf70acf08bd6d5ac38e40c606c0117d6e', receiptRef: 'MAG-AUTO-0022600074-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-27: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600073': Object.freeze({ digest: '8b3d4d6062cb4a11bcac23075cd711a28c2dc8878fa179dbdb4db6273229faaa', receiptRef: 'MAG-AUTO-0022600073-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-28: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600297': Object.freeze({ digest: 'c79d162685c7deadc9638985ee9ef5c79db4e7098afccc4f19c4ffc744366a80', receiptRef: 'MAG-AUTO-0022600297-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-28: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600298': Object.freeze({ digest: '90abaab18c1ee034b14776d8ded643019565716bb65d72f77feb533e3c29fbc5', receiptRef: 'MAG-AUTO-0022600298-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-28: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600299': Object.freeze({ digest: 'b909e67287d6be08e9c8db56e87c4664321b8703e875b74f151501fdb5f1ade0', receiptRef: 'MAG-AUTO-0022600299-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-28: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600300': Object.freeze({ digest: '1e0e154de282451f2878eb67c5cd95b14fd628c5cef637b61abafe0a4e221aea', receiptRef: 'MAG-AUTO-0022600300-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-28: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600301': Object.freeze({ digest: '8fc24715aa01211104796e83539319ae2bda3ddb884406cc654a97c5b5898835', receiptRef: 'MAG-AUTO-0022600301-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-21: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600274': Object.freeze({ digest: 'e2e8aab277d50dc92db22fbd829e18a33081d65f57608473f51baeeb488f3fb5', receiptRef: 'MAG-AUTO-0022600274-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-29: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600305': Object.freeze({ digest: '7ee7315936adfa82f4566c86dc84312394e47988b01b1d997081bcdbf9b76636', receiptRef: 'MAG-AUTO-0022600305-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-29: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600303': Object.freeze({ digest: 'dcbe0a57bbe58e9bb1f79b90070e1688b1ad562e7ff3706b73b93a3ed8431b57', receiptRef: 'MAG-AUTO-0022600303-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-29: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600302': Object.freeze({ digest: '27130f130badf8af8fa90f8d17fb0904cc7d6104cc5d9a86c029aabd1bd25743', receiptRef: 'MAG-AUTO-0022600302-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-29: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600304': Object.freeze({ digest: 'ad6a535becf643833cf374c914057fdff00be5ff6915d6b1a9876948e5e7fe00', receiptRef: 'MAG-AUTO-0022600304-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-29: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600306': Object.freeze({ digest: 'cf49a5905c07c14330403535cc79aa2c3035d34db792a323a01ac30247830e36', receiptRef: 'MAG-AUTO-0022600306-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-29: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600307': Object.freeze({ digest: '5e3d584efc92738101f62b71f3903f7cd53feed7df5045f337db9a338dd91e27', receiptRef: 'MAG-AUTO-0022600307-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-29: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600308': Object.freeze({ digest: 'adec83a2acef1a6ff5c63abead325575e7a4e595174eb6cb66be13a5ffe24c60', receiptRef: 'MAG-AUTO-0022600308-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-29: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600309': Object.freeze({ digest: 'abae16e4d78373fe2c36c2074c91916ca116c652a98185159cdf6c066e9b4009', receiptRef: 'MAG-AUTO-0022600309-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-29: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600310': Object.freeze({ digest: '25ed73a43c69f377bd5e4d3ce50f7b086de79b921b82ac0031afd1ec59b526e0', receiptRef: 'MAG-AUTO-0022600310-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-29: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600311': Object.freeze({ digest: 'e8fb9f28a22b966d324f3fb9676c65ce16cbfbf724389ee552fc1c68e5c35d5f', receiptRef: 'MAG-AUTO-0022600311-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-30: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600312': Object.freeze({ digest: '14055bf81ea9c8a87bc59385e123415ace0d3659f7c96cdaebf808a0a3af1b24', receiptRef: 'MAG-AUTO-0022600312-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-30: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600313': Object.freeze({ digest: '5f59f96d4f3ce71970c56e19ee16a8bf7fe9758fe9f726b6fac8ed3aab51f807', receiptRef: 'MAG-AUTO-0022600313-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-30: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600314': Object.freeze({ digest: '29939babd7307e724ce0e7745d754c1478150effaf62e0da9b449aabbff4118e', receiptRef: 'MAG-AUTO-0022600314-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-30: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600315': Object.freeze({ digest: '90377e36e8acd83716b73243a8867976a33c3f804d72570cbe07880a4c1c92d0', receiptRef: 'MAG-AUTO-0022600315-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-30: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600317': Object.freeze({ digest: '361f904f6f23dfee7a22c0ee2c7e4e45764fd8fe36bbbe42d0f355cbd461b3fe', receiptRef: 'MAG-AUTO-0022600317-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-30: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600316': Object.freeze({ digest: '6044c8db83129a9adc363dbcaa0b749d138f3e8dff6d19a43323107bd8a5aa74', receiptRef: 'MAG-AUTO-0022600316-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-11-30: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600318': Object.freeze({ digest: 'a62c7e39caf11e915c450ec843e26bf865091b83b132fdce19185175a8d741b2', receiptRef: 'MAG-AUTO-0022600318-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-01: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600320': Object.freeze({ digest: 'd4ac63e798048e8646393d2a2f82887c5c5379a357eda1be9d28564ee68a8e91', receiptRef: 'MAG-AUTO-0022600320-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-01: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600319': Object.freeze({ digest: '0f7009413834916ffab37aa00a8a2925d3ad14da20ceedbdd795d5f69e0a635b', receiptRef: 'MAG-AUTO-0022600319-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-01: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600321': Object.freeze({ digest: '6ddc453e202ecf453782f1dec103afaf580fad5a928b8b136987489746dc2efc', receiptRef: 'MAG-AUTO-0022600321-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-01: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600322': Object.freeze({ digest: '29e1f09704c25d349f04f633e6eb81acc50d82ec14462c05250d59f05c0197aa', receiptRef: 'MAG-AUTO-0022600322-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-01: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600323': Object.freeze({ digest: '5308c100b1de9892a1b198e1491bc1a615686f61b3898657fb5e3c5c5a35b479', receiptRef: 'MAG-AUTO-0022600323-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-01: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600324': Object.freeze({ digest: '9aad410a06016a25fa94d93d12a0043213a528c7a16b3731ca5b17a853631e12', receiptRef: 'MAG-AUTO-0022600324-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-01: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600326': Object.freeze({ digest: '830b7a1405f3b6ee21141218a05eb4e505a67cb35a24bd4c8f71ad686a0b64c1', receiptRef: 'MAG-AUTO-0022600326-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-01: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600325': Object.freeze({ digest: '4416a861881ba20d628f0831a24408f011ccb26a7521285c74e2835b319632d2', receiptRef: 'MAG-AUTO-0022600325-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-02: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600327': Object.freeze({ digest: 'b53993f47fc11e970c1968df96097d359eaa322d38656db7cf3e87f37551ed15', receiptRef: 'MAG-AUTO-0022600327-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-02: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600328': Object.freeze({ digest: '1f9d869f1fae2e5798f78ac65439d145df96bf7df88b54b658519c31f5369989', receiptRef: 'MAG-AUTO-0022600328-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-02: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600329': Object.freeze({ digest: 'ec4a7affd8233235b1c25e8b60ca47a734a7c30ffbc497251998508be5b2a223', receiptRef: 'MAG-AUTO-0022600329-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-02: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600331': Object.freeze({ digest: '6f4d0eed6410974b5b1381cebe6575a83e8363d084abe5ca10a12c2cfd76c5db', receiptRef: 'MAG-AUTO-0022600331-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-02: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600330': Object.freeze({ digest: '256f1aeaddd54902c355efec39cbd9e4794e36d9dd395217b03ef23db650c4ce', receiptRef: 'MAG-AUTO-0022600330-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-02: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600332': Object.freeze({ digest: 'b2c674001443e61c2f90ad92a6a01b06adef4b5f180111fe19d2f93a33dfd461', receiptRef: 'MAG-AUTO-0022600332-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-02: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600333': Object.freeze({ digest: 'b6daeff8192eef50d6032bc08061d94cf58b025352dc5f9a4c0fd2eac496f65b', receiptRef: 'MAG-AUTO-0022600333-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-02: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600336': Object.freeze({ digest: '82fc12e93858a5a2aa01b2f710baf94dd50331ec7eba9ed7ac4f6c49f7858c34', receiptRef: 'MAG-AUTO-0022600336-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-02: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600339': Object.freeze({ digest: '2d698ed8aab3392f9d29fbf51c62242c570fe4213d1d4416a1e658e2aaabb851', receiptRef: 'MAG-AUTO-0022600339-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-02: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600334': Object.freeze({ digest: 'ebcfd7636ce04f49725c78a1db87eb3f8b058a7b436942a534b2f87fc5d1deed', receiptRef: 'MAG-AUTO-0022600334-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-02: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600335': Object.freeze({ digest: 'a67e03d04cd89feef671c3b129dd58b3c85985b5c0d99e5ae9aee85332855f7a', receiptRef: 'MAG-AUTO-0022600335-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-03: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600337': Object.freeze({ digest: '664efc748ac6f7a8c86a6867b5cc508eff391f70f18dbedff4488cd7801059bf', receiptRef: 'MAG-AUTO-0022600337-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-03: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600338': Object.freeze({ digest: '34e6b7abaa5daf8821aaf2a021484ff4edde8a012dd9ac973a4ffbf59aeedff1', receiptRef: 'MAG-AUTO-0022600338-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-03: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022600340': Object.freeze({ digest: '579a5d54b0f11642f549665b4efd3f467f155c92150a673cb49ad1b8f3496cfa', receiptRef: 'MAG-AUTO-0022600340-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-04: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022601202': Object.freeze({ digest: '3f77dcfcc4ea70a7c01e560d575607f52c1a15b0e97b6c1d4ddf5da082afc625', receiptRef: 'MAG-AUTO-0022601202-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-04: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022601203': Object.freeze({ digest: 'b72d9576ce02608bd98e143531bd5f4a86ac37fdcfd481ced29627393a100128', receiptRef: 'MAG-AUTO-0022601203-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-05: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022601204': Object.freeze({ digest: '877a530f88e082d3edef442d671ef39c3056e9bda256e33e649e2a8e9e88491e', receiptRef: 'MAG-AUTO-0022601204-R1' }),
    /* Automated two-source verification (scripts/nba-daily-results.js), league day 2026-12-05: NBA OFFICIAL_FINAL_VERIFIED + ESPN SCORE_MATCH. */
    '0022601201': Object.freeze({ digest: '1c397d4de26d3801212885c69e3ac8a9ca84ca5233abfab2156aa143758f0c6b', receiptRef: 'MAG-AUTO-0022601201-R1' })
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = pins;
  else {
    root.MOSPORT_RESULT_PINS = pins;
    root.MOSPORT_PREGAME_PINS = pregamePins;
  }
})(typeof window !== 'undefined' ? window : globalThis);
