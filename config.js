// config.js — ligação com o Google (Firebase). Versão para o GitHub.
//
// Com este bloco preenchido, o programa passa a usar login por e-mail e senha
// e a salvar tudo no Firestore (nuvem), para todos os usuários.

export const firebaseConfig = {
  apiKey: "AIzaSyACW6_uRa6qbONzHBRCrkt0kIh6V8i5bI8",
  authDomain: "escalas-iseo-63782.firebaseapp.com",
  projectId: "escalas-iseo-63782",
  storageBucket: "escalas-iseo-63782.firebasestorage.app",
  messagingSenderId: "317492216459",
  appId: "1:317492216459:web:b71a3d70163eda3aca8a8e"
};

// Região onde ficam as funções do administrador (criar acesso, voltar senha ao padrão…).
// Só mude se o GUIA-COMPARTILHAR.md mandar.
export const regiaoFuncoes = 'southamerica-east1';
