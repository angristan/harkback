{ blood }:
''
  doc="$out/share/doc/harkback"
  install -Dm644 ${../LICENSE} "$doc/LICENSE"
  install -m644 ${../THIRD_PARTY_NOTICES.md} "$doc/THIRD_PARTY_NOTICES.md"
  mkdir -p "$doc/blood"
  install -m644 ${blood.source}/{LICENSE,THIRD-PARTY-NOTICES.md,UNICODE-LICENSE.txt} "$doc/blood/"
''
