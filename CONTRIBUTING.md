# 🤝 Guia de Contribuição

Para manter o histórico do repositório limpo e evitar conflitos entre os integrantes, siga este fluxo de trabalho.

## 1. Fluxo de Branches
Nunca faça alterações grandes direto na `main`. Crie uma branch por tarefa:

~~~bash
git checkout main
git pull origin main
git checkout -b feat/nome-da-tarefa
~~~

## 2. Padrão de Commits (Conventional Commits)
Use prefixos claros em todas as mensagens de commit:

* `feat:` nova funcionalidade (ex.: `feat: integra leitura digital do sensor MQ-2`)
* `fix:` correção de bug (ex.: `fix: corrige debounce do botao de silenciar`)
* `docs:` documentação (ex.: `docs: adiciona prints do DynamoDB no README`)
* `chore:` configuração, build ou CI (ex.: `chore: adiciona workflow de build no PlatformIO`)
* `refactor:` melhoria de código sem mudar comportamento

## 3. Pull Request e Segurança
1. Suba sua branch: `git push -u origin feat/nome-da-tarefa`
2. Abra um **Pull Request** para `main` preenchendo o checklist do template.
3. Aguarde os checks do **GitHub Actions** ficarem verdes antes do merge.
4. **Regra zero:** nunca faça commit de `.pem`, `.key`, `.crt` ou `include/secrets.h`.
