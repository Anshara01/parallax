# Use of artificial intelligence

The examination permits AI. Claude (Anthropic) was used throughout, and it **drafted most of the code, tests and documents** in this release from the paper and the starter. This record does not claim otherwise.

| Claim or output considered                                    | How it was checked                                                                                                                                           | Decision                                       |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| The starter planner ignores stalls and sorts cube labels away | Seeded small shows compared with a plain exhaustive search                                                                                                   | Planner rewritten                              |
| The new planner is optimal                                    | 24 random shows against the exhaustive search; separate verifier on both public scores                                                                       | Accepted                                       |
| The smallest-edit search is correct                           | First version of the test compared **zero** cases that needed a repair, so it proved nothing. It was rewritten to damage winnable shows by one or two pixels | Accepted after the stronger test               |
| The service works on two replicas                             | Tests against real PostgreSQL and Redis                                                                                                                      | Accepted                                       |
| NGINX could resend commands after an error                    | Resending may hide which request succeeded                                                                                                                   | Rejected: the client retries with the same key |
| Four cubes without cues is fast enough                        | Measured at about 15 s                                                                                                                                       | Accepted with the limit written down           |

No password, token or other student's work was given to the tool. The generated `.env` is not in this archive.
