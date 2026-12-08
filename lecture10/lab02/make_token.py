from datetime import datetime, timedelta, timezone
import os
import sys

import jwt

secret = os.environ["JWT_SECRET"]
sub = sys.argv[1] if len(sys.argv) > 1 else "sv01"
exp = datetime.now(timezone.utc) + timedelta(minutes=15)

token = jwt.encode({"sub": sub, "exp": exp}, secret, algorithm="HS256")
print(token)
