{
  description = "girih dev environment";

  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/b40629efe5d6ec48dd1efba650c797ddbd39ace0";
  };

  outputs = { self, nixpkgs }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };
    in {
      devShells.${system}.default = pkgs.mkShell {
        buildInputs = [ pkgs.nodejs pkgs.nodePackages.npm ];
        shellHook = ''
          echo "node $(node --version), npm $(npm --version)"
        '';
      };
    };
}
