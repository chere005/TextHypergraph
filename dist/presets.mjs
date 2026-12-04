export const cvPresets = {
  english: [
    ['CVC', 'cat'],
    ['CCVC', 'from'],
    ['*VV*', 'rain'],
    ['C?C', 'dog'],
    ['CVC CVC', 'cat sat'],
    ['CVC CV*', 'dog watched'],
  ],
  eva: [
    ['CVVVC', 'daiin'],
    ['CVCVCC', 'qokedy'],
    ['CVCVVVC', 'qokaiin'],
    ['CVVVC CVVVC', 'daiin daiin'],
    ['CVCVCC CVVVC', 'qokedy daiin'],
    ['CV* CVVVC', 'qokeey daiin'],
  ],
};

export const syntaxPresets = [
  ['S(NP,VP)', 'Subject and predicate'],
  ['NP(DET,N)', 'Determiner and noun'],
  ['VP(V,NP,PP)', 'Verb, object, and prepositional phrase'],
  ['PP(PREP,NP)', 'Prepositional phrase'],
  ['VP(V,PP)', 'Verb and prepositional phrase'],
  ['VP(V,*)', 'Verb and any second branch'],
  ['S(SBAR,S)', 'Subordinate and main clause'],
  ['NP', 'Any noun phrase'],
];
