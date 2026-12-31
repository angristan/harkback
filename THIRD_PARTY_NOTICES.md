# Third-party notices

Harkback uses [Tallyho 0.10](https://github.com/angristan/tallyho/tree/24b1dac0b150db1a98844a642a8bd817570979b2)
under the [same MIT license](LICENSE) as Harkback. The following notices
cover its stopword lists, stemming algorithms and Tantivy contributions.

The CLI also includes code from [Blood 0.0.29](https://github.com/anomalyco/blood/tree/v0.0.29).
The Nix build installs Blood's [MIT license](https://github.com/anomalyco/blood/blob/v0.0.29/LICENSE),
[third-party notices](https://github.com/anomalyco/blood/blob/v0.0.29/THIRD-PARTY-NOTICES.md)
and [Unicode license](https://github.com/anomalyco/blood/blob/v0.0.29/UNICODE-LICENSE.txt)
under `share/doc/harkback/blood/`.

## Stopword lists

The language presets in [stopwords.blood](https://github.com/angristan/tallyho/blob/24b1dac0b150db1a98844a642a8bd817570979b2/tallyho/stopwords.blood) use the
[Snowball lists distributed with Tantivy 0.26.2](https://github.com/quickwit-oss/tantivy/blob/0.26.2/src/tokenizer/stop_word_filter/stopwords.rs),
sorted and deduplicated. The [English preset](https://github.com/quickwit-oss/tantivy/blob/0.26.2/src/tokenizer/stop_word_filter/mod.rs)
uses the same 33 words as Tantivy's English filter.

```text
These stop word lists are from the Snowball project (https://snowballstem.org/)
which carries the following copyright and license:

Copyright (c) 2001, Dr Martin Porter
Copyright (c) 2004,2005, Richard Boulton
Copyright (c) 2013, Yoshiki Shibukawa
Copyright (c) 2006,2007,2009,2010,2011,2014-2019, Olly Betts
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:

  1. Redistributions of source code must retain the above copyright notice,
     this list of conditions and the following disclaimer.
  2. Redistributions in binary form must reproduce the above copyright notice,
     this list of conditions and the following disclaimer in the documentation
     and/or other materials provided with the distribution.
  3. Neither the name of the Snowball project nor the names of its contributors
     may be used to endorse or promote products derived from this software
     without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## Snowball algorithms

The [analyzers](https://github.com/angristan/tallyho/blob/24b1dac0b150db1a98844a642a8bd817570979b2/docs/analyzer-compatibility.md) implement the classic
English, French, German, Italian and Spanish Snowball algorithms in Blood.
For the algorithm sources and license, see
[Snowball](https://github.com/snowballstem/snowball/tree/3cc18577c85ae6aedc5e7d2d5671974aaba5dc61/algorithms)
and its [copyright notice](https://github.com/snowballstem/snowball/blob/3cc18577c85ae6aedc5e7d2d5671974aaba5dc61/COPYING).

```text
Copyright (c) 2001, Dr Martin Porter
Copyright (c) 2004,2005, Richard Boulton
Copyright (c) 2013, Yoshiki Shibukawa
Copyright (c) 2006-2025, Olly Betts
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:

  1. Redistributions of source code must retain the above copyright notice,
     this list of conditions and the following disclaimer.
  2. Redistributions in binary form must reproduce the above copyright notice,
     this list of conditions and the following disclaimer in the documentation
     and/or other materials provided with the distribution.
  3. Neither the name of the Snowball project nor the names of its contributors
     may be used to endorse or promote products derived from this software
     without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## Tantivy

[License](https://github.com/quickwit-oss/tantivy/blob/0.26.2/LICENSE)

```text
Copyright (c) 2018 by the project authors, as listed in the AUTHORS file.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
