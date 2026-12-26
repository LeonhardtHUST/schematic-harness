module interlock(input A, B, C, output Y, Z, TAP, INV, SHARED);
  wire ab, bc, ac, enable, n_ab, n_bc, n_ac;
  and (ab, A, B);
  and (bc, B, C);
  and (ac, A, C);
  not (n_ab, ab);
  not (n_bc, bc);
  not (n_ac, ac);
  and (enable, n_ab, n_bc);
  not (Y, enable);
  assign Z = n_ab ^ n_bc;
  assign TAP = ac;
  assign INV = n_ac;
  assign SHARED = ~bc;
endmodule
