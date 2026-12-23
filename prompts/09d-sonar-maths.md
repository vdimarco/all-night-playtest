SonarQube's gate on main fails because of src/game/math.ts. Fix every issue in prompts/sonar-issues.txt by rewriting the code, without suppressing anything. No network, no browser, no graphics card. Run tests with `node --test --test-skip-pattern="one full clip" "test/**/*.test.ts"`.

- Not one output bit may change. First write a scratch copy of today's functions under night/.tmp and compare old and new on at least 5 million inputs per function, including NaN, both infinities, both zeros, subnormals, huge values, exact multiples of pi/2 and the neighbours of every branch limit. Report the count of differences; it must be 0.
- (x - x) and (x - x) / (x - x) are fdlibm's way to make NaN or 0: return the value itself (Number.NaN) in clear branches.
- `| 0` to drop a fraction becomes Math.trunc only where the value is within the 32-bit range and no wrap-around is used; where wrap-around matters, use an Int32Array or another form Sonar accepts.
- Literals that lose precision: write the shortest digits that give the same double, and check that they do.
- Split long functions if that keeps the bits.
Speed must not drop by more than 10%: compare a scan of 60 nights before and after, with `--workers 2`.

Also: the report shows absolute paths of clips. Show them relative to the project folder.

Do not commit. End with the typecheck and tests.
