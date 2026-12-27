# Security

Please report vulnerabilities in private, through [Report a vulnerability](https://github.com/marden-melo/wherelost/security/advisories/new), and not in a public issue.

Fixes go into the latest version.

wherelost is a development tool that runs inside your app and changes the code of each file in memory when Node.js loads it. Your files on the disk are not touched. It keeps places in your code and counts. It never writes down what is in a context, and it sends nothing anywhere. While a command runs, its notes stay in a temporary folder that only your user can read and that is deleted at the end.
