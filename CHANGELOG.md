# 📝 Changelog

Todas as mudanças relevantes deste projeto são documentadas neste arquivo, seguindo o padrão [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e Versionamento Semântico.

## [Unreleased]
### Adicionado
- Pipeline de CI no GitHub Actions (verificação de segurança + build PlatformIO).
- Documentação de arquitetura com diagrama Mermaid e contrato MQTT/DynamoDB (`docs/ARQUITETURA.md`).
- Levantamento completo de requisitos (RF, RNF, RN e Histórias de Usuário) em `REQUISITOS.md`.
- Templates de Pull Request, Issues e guia de contribuição (`CONTRIBUTING.md`).
- Modelo seguro de credenciais em `include/secrets.h.example`.

### Alterado
- Pinagem adaptada para ESP32 com MQ-2 (`GPIO 4/5`), Buzzer (`GPIO 6`), DHT22 (`GPIO 7`), 3 LEDs (`GPIO 12/13/14`) e Botão (`GPIO 17`).
- Reorganização dos arquivos legados do template para `docs/referencia-template/`.

## [0.1.0] - 2026-12-07
### Adicionado
- Estrutura inicial do repositório baseada em `ConectividadeESP32`.
- Protótipo inicial do circuito e simulação no Wokwi.
