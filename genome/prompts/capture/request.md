{{!-- A piece's request, kept in its folder of the capture's working folder (src/capture/pieces.ts): what the person asked --}}
{{!-- for with one /capture, as they gave it, for the capture's agent to read again once its conversation is summed up. --}}
# Piece {{number}} of the capture, as the person asked for it
{{#if asked}}

What to capture, in their words:

{{what}}
{{/if}}
{{#if guided}}

Their guide, from {{guideFile}}:

{{guide}}
{{/if}}
