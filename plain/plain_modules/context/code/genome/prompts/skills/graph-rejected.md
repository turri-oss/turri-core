{{!-- A step sent back by its gate. `critique`: what the review found, a violation a line. --}}
Your previous attempt at step '{{step}}' was rejected by review.

<violations>
{{critique}}
</violations>

Fix every violation and call write_artifact again with the same path.
Do not argue with the review and do not explain yourself - rewrite the artifact.
