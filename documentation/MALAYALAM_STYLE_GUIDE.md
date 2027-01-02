# Thudakkam Malayalam style guide

Use this guide for every Malayalam string: web (`web/shared/i18n/ml.json`), the API (`api/locale/ml.po`), and the apps (`mobile/src/i18n/mobile.ml.json`). Add new terms here before you use them.

## Voice

- Write it as if it was first written in Malayalam, not translated from English. Read it aloud. If it sounds like a government form or an advert, rewrite it.
- Use short sentences. Be warm and respectful, but not stiff. Address the user as നിങ്ങൾ.
- Buttons use the polite imperative ending in -ൂ (സൂക്ഷിക്കൂ, അയക്കൂ). Settings, permission and menu labels use the -ാം / -ുക form (തിരുത്താം, നീക്കം ചെയ്യുക).
- Don't use marketing filler. Use കണ്ടെത്താം, അനുഭവിക്കാം and ആഘോഷിക്കാം rarely.
- Never promise anything the product does not enforce. The Malayalam must make the same claims as the English, no more and no less.
- Never write സ്ഥാനാർത്ഥി or ഉദ്യോഗാർത്ഥി. Use പ്രൊഫൈൽ ഉടമ, അവർ, or the person's name.
- Keep the familiar loanwords that people really use: OTP, ലോഗിൻ, ലോഗൗട്ട്, പാസ്‌വേഡ്, ഇമെയിൽ, പ്രൊഫൈൽ, ഫോട്ടോ, ബ്രോക്കർ, ബ്ലോക്ക്, പ്ലാൻ, ലിങ്ക്, ആപ്പ്, ഫിൽട്ടർ, ഡൗൺലോഡ്. Brokers use ക്ലയന്റ്, so the broker portal keeps it.

## The mutual-consent sentence

Wherever the product explains that conversation needs both people's agreement, use exactly this sentence:

> രണ്ടുപേരുടെയും സമ്മതത്തോടെ മാത്രമേ പരസ്പരം സംസാരിക്കാനാകൂ.

Don't use ഇരുവരും സമ്മതിച്ചാൽ മാത്രം ബന്ധപ്പെടാം or other variations. The rule behind the sentence is this: one person can't start a conversation alone, an interest has to be accepted, and a private conversation opens only after that.

## Terms

| English | Malayalam | Notes |
|---|---|---|
| Life partner | ജീവിതപങ്കാളി | പങ്കാളി alone is fine once the context is clear |
| Profile | പ്രൊഫൈൽ | |
| Profile owner (the member) | പ്രൊഫൈൽ ഉടമ | never സ്ഥാനാർത്ഥി |
| Partner preferences | പങ്കാളിയെക്കുറിച്ചുള്ള പ്രതീക്ഷകൾ | in running text: നിങ്ങളുടെ പ്രതീക്ഷകൾ |
| Matches / suitable profiles | അനുയോജ്യമായ പ്രൊഫൈലുകൾ | for people: അനുയോജ്യരായവർ |
| Find matches (button) | അനുയോജ്യമായ പ്രൊഫൈലുകൾ കാണുക | |
| Discover (nav) | അനുയോജ്യരായവർ | |
| Matches nav group | വിവാഹാലോചന | |
| Mutual matches / connections | പരസ്പരം സമ്മതിച്ചവർ | people who both accepted an interest |
| Interest | താൽപ്പര്യം | |
| Send interest | താൽപ്പര്യം അറിയിക്കുക / അറിയിക്കൂ | |
| Accept / decline | സ്വീകരിക്കുക / വേണ്ടെന്നു വെക്കുക (button: വേണ്ട) | |
| Shortlist | ഇഷ്ടപ്പെട്ട പ്രൊഫൈലുകൾ (nav and short labels: ഇഷ്ടപ്പെട്ടവ) | add: ഇഷ്ടപ്പെട്ടവയിൽ ചേർക്കൂ |
| Profile verification / ID verification | ഐഡി സ്ഥിരീകരണം | verify: തിരിച്ചറിയൽ രേഖ നൽകി ഐഡി സ്ഥിരീകരിക്കാം |
| Profile approval | പ്രൊഫൈൽ അംഗീകാരം | approved: അംഗീകരിച്ചു; under review: പരിശോധനയിലാണ് |
| Privacy settings | സ്വകാര്യതാ ക്രമീകരണങ്ങൾ | settings: ക്രമീകരണങ്ങൾ |
| Photo access | ഫോട്ടോ കാണാനുള്ള അനുവാദം | |
| Parents / guardian | മാതാപിതാക്കൾ / രക്ഷിതാവ് | family (people): വീട്ടുകാർ; one member: കുടുംബാംഗം |
| Private conversation | സ്വകാര്യ സംഭാഷണം | chat: സംഭാഷണം; message: സന്ദേശം |
| Notifications | അറിയിപ്പുകൾ | |
| Contact details | ബന്ധപ്പെടാനുള്ള വിവരങ്ങൾ | |
| Our team | ഞങ്ങളുടെ സംഘം | support team: സഹായസംഘം; safety team: സുരക്ഷാസംഘം |
| Report (member side) | പരാതിപ്പെടുക / പരാതി | the admin portal still says റിപ്പോർട്ട് |
| Pause profile | പ്രൊഫൈൽ താൽക്കാലികമായി മറച്ചുവെക്കുക | paused: മറച്ചുവെച്ചു |
| Suspend | വിലക്കുക | suspended: വിലക്കി / വിലക്കുണ്ട് |
| Active | സജീവം | |
| Save / Edit / Delete / Remove | സൂക്ഷിക്കൂ / തിരുത്തൂ / നീക്കം ചെയ്യൂ / നീക്കൂ | |
| Upload a photo | ഫോട്ടോ ചേർക്കൂ | |
| Our team will review and act | ഞങ്ങളുടെ സംഘം പരാതി പരിശോധിച്ച് ആവശ്യമായ നടപടി സ്വീകരിക്കും | never നോക്കിക്കൊള്ളും |

## Avoid

| Don't write | Write |
|---|---|
| മാച്ചുകൾ കാണൂ | അനുയോജ്യമായ പ്രൊഫൈലുകൾ കാണുക |
| ഷോർട്ട്‌ലിസ്റ്റ് ചെയ്യൂ | ഇഷ്ടപ്പെട്ടവയിൽ ചേർക്കൂ |
| പ്രൈവസി സെറ്റിങ്സ് | സ്വകാര്യതാ ക്രമീകരണങ്ങൾ |
| ഒരു പൂർണ്ണ ജീവിതപങ്കാളി | ജീവിതയാത്രയിൽ ഒപ്പം നടക്കാൻ ഒരാൾ |
| ഒന്ന് മാറിനിൽക്കണോ? | പ്രൊഫൈൽ താൽക്കാലികമായി മറച്ചുവെക്കാം |
| ഞങ്ങളുടെ ടീം നോക്കിക്കൊള്ളും | ഞങ്ങളുടെ സംഘം പരാതി പരിശോധിച്ച് ആവശ്യമായ നടപടി സ്വീകരിക്കും |
| സേവ് ചെയ്യൂ, ഡിലീറ്റ് ചെയ്യൂ, മെസേജ്, ചാറ്റ് | സൂക്ഷിക്കൂ, നീക്കം ചെയ്യൂ, സന്ദേശം, സംഭാഷണം |
| ഗുഡ് മോർണിംഗ് | സുപ്രഭാതം |

## Typography

- Don't use letter-spacing on Malayalam. Headings use a line-height of about 1.38 to 1.4, and body text 1.7 to 1.75.
- Use weight 700 for display text. Malayalam needs its own smaller sizes (`[&:lang(ml)]:`) because its words are longer.
- Check every new label at 360 px. If a Malayalam button wraps, give it a shorter label for mobile rather than shrinking the font.
