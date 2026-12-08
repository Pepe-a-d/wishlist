#!/usr/bin/env python3
"""Crea el atajo de iPhone «Añadir a la lista».

Uso:  python3 scripts/atajo.py <owner_token>
Deja atajo/Añadir a la lista.shortcut (firmado si macOS puede firmarlo).

El archivo lleva dentro el token de admin: no se sube a git (atajo/ está en
.gitignore) ni se comparte con nadie.

Qué hace el atajo:
  · Aparece en el menú Compartir para enlaces y texto (Safari, Amazon, Zara…).
  · Si se abre sin nada (desde la pantalla de inicio), usa el portapapeles.
  · Manda lo compartido a la función wl-link, que lee nombre y precio y lo
    guarda, y enseña el resultado en una notificación.
"""
import plistlib
import re
import subprocess
import sys
import uuid
from pathlib import Path

FUNCTION_URL = 'https://nomwojgchjzsrominlng.supabase.co/functions/v1/wl-link'
NAME = 'Añadir a la lista'

token = sys.argv[1] if len(sys.argv) > 1 else ''
if not re.fullmatch(r'[0-9a-f]{64}', token):
    sys.exit('Uso: python3 scripts/atajo.py <owner_token de 64 caracteres>')


def text(s):
    return {'Value': {'string': s, 'attachmentsByRange': {}}, 'WFSerializationType': 'WFTextTokenString'}


def var(kind, **extra):
    # Un hueco con una variable mágica (U+FFFC marca el sitio).
    return {
        'Value': {'string': '￼', 'attachmentsByRange': {'{0, 1}': {'Type': kind, **extra}}},
        'WFSerializationType': 'WFTextTokenString',
    }


def field(key, value):
    return {'WFItemType': 0, 'WFKey': text(key), 'WFValue': value}


request_id = str(uuid.uuid4()).upper()

actions = [
    {
        'WFWorkflowActionIdentifier': 'is.workflow.actions.downloadurl',
        'WFWorkflowActionParameters': {
            'UUID': request_id,
            'WFURL': FUNCTION_URL,
            'WFHTTPMethod': 'POST',
            'WFHTTPBodyType': 'JSON',
            'WFJSONValues': {
                'Value': {
                    'WFDictionaryFieldValueItems': [
                        field('token', text(token)),
                        field('input', var('ExtensionInput')),
                        field('reply', text('text')),
                    ]
                },
                'WFSerializationType': 'WFDictionaryFieldValue',
            },
        },
    },
    {
        'WFWorkflowActionIdentifier': 'is.workflow.actions.notification',
        'WFWorkflowActionParameters': {
            'WFNotificationActionTitle': text('Lista'),
            'WFNotificationActionBody': var('ActionOutput', OutputUUID=request_id, OutputName='Contents of URL'),
            'WFNotificationActionSound': False,
        },
    },
]

shortcut = {
    'WFWorkflowClientVersion': '2605.0.5',
    'WFWorkflowMinimumClientVersion': 900,
    'WFWorkflowMinimumClientVersionString': '900',
    'WFWorkflowIcon': {'WFWorkflowIconStartColor': 255, 'WFWorkflowIconGlyphNumber': 59511},
    'WFWorkflowImportQuestions': [],
    'WFWorkflowTypes': ['ActionExtension'],
    'WFWorkflowInputContentItemClasses': ['WFURLContentItem', 'WFStringContentItem'],
    'WFWorkflowOutputContentItemClasses': [],
    'WFWorkflowHasShortcutInputVariables': True,
    'WFWorkflowNoInputBehavior': {'Name': 'WFWorkflowNoInputBehaviorGetClipboard', 'Parameters': {}},
    'WFQuickActionSurfaces': [],
    'WFWorkflowActions': actions,
}

out_dir = Path(__file__).resolve().parent.parent / 'atajo'
out_dir.mkdir(exist_ok=True)
raw = out_dir / f'{NAME} (sin firmar).shortcut'
signed = out_dir / f'{NAME}.shortcut'
raw.write_bytes(plistlib.dumps(shortcut, fmt=plistlib.FMT_BINARY))

try:
    subprocess.run(['shortcuts', 'sign', '--mode', 'anyone', '--input', str(raw), '--output', str(signed)],
                   check=True, capture_output=True, timeout=120)
    raw.unlink()
    print(f'Listo: {signed}')
except Exception as e:  # sin firmar no se puede importar en iOS 15+
    print(f'No se pudo firmar ({e}). Queda sin firmar: {raw}')
