# Updated by .github/workflows/release.yml on every tagged release.
class Homie < Formula
  desc "Run a Mac home server's compose apps: updates, backups, health checks and a portal"
  homepage "https://github.com/BennoCrafter/homie"
  url "https://github.com/BennoCrafter/homie/archive/refs/tags/v0.1.10.tar.gz"
  sha256 "44a80643b04d5702700886da60ea4e3c8a0c2ac2ba1edf35f8ad3cf6aa0a9bb4"
  license "MIT"

  depends_on :macos
  depends_on "python@3.14"

  def install
    libexec.install Dir["*"]
    (bin/"homie").write <<~SH
      #!/bin/sh
      exec "#{Formula["python@3.14"].opt_bin}/python3.14" "#{libexec}/bin/homie" "$@"
    SH
  end

  test do
    assert_equal version.to_s, shell_output("#{bin}/homie --version").strip
  end
end
